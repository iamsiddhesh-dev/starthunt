// Walking a chain of models until one answers.

import { wrapLanguageModel, type LanguageModel } from "ai";
import { isKeyRejected, retryAfterMs, shouldFailOver, statusOf } from "./errors";
import type { ProviderName } from "./providers";
import { runAttempt } from "./usage";

export type ProviderModel = ReturnType<typeof wrapLanguageModel>;

export interface ChatModelChoice {
  model: LanguageModel;
  provider: ProviderName;
  /** Names the key in logs (providers.ts keyName). Never the key itself. */
  keyId: string;
}

// The most one call will spend waiting once every model is busy. Chat and rerank
// run inside a 45s turn (app/api/chat/route.ts), so they get the short budget.
// Resume reading and drafts have no turn to fit in, and a failed upload is worse
// than a slow one.
export const CHAT_WAIT_MS = 20_000;
export const OFFLINE_WAIT_MS = 45_000;

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

/**
 * Make one model call, trying each entry of a chain in turn.
 *
 * A busy model is left at once, never waited on while another entry is
 * untried: each model has its own rate limit, so the next one can answer now.
 * Only when every entry has failed does this wait, for the shortest delay any
 * provider asked for, and go round again. Callers must pass `maxRetries: 0` to
 * the SDK, or it does its own waiting underneath this.
 */
export async function tryInOrder<E extends { keyId: string }, T>(
  entries: E[],
  call: (entry: E) => PromiseLike<T>,
  signal?: AbortSignal,
  maxWaitMs: number = CHAT_WAIT_MS,
): Promise<T> {
  // Keys the provider refused. One key appears once per model, so this saves a
  // pointless round trip for each of its other entries.
  const deadKeys = new Set<string>();
  const callId = crypto.randomUUID();
  let lastErr: unknown;
  let waited = 0;
  let busy = false;

  for (let round = 0; ; round++) {
    let soonest = Infinity;
    for (const [position, entry] of entries.entries()) {
      signal?.throwIfAborted();
      if (deadKeys.has(entry.keyId)) continue;
      try {
        return await runAttempt({ callId, position, round, signal }, () => call(entry));
      } catch (err) {
        if (isKeyRejected(err)) {
          deadKeys.add(entry.keyId);
          console.error(`[llm] provider rejected key ${entry.keyId}. Check the provider key env vars.`);
          // Kept only if nothing better turns up: "busy" says more than this.
          lastErr ??= err;
          continue;
        }
        // 404 is a model that has been retired. It must not stop the chain.
        const gone = statusOf(err) === 404;
        if (gone) console.error(`[llm] model not found, skipping:`, (err as Error).message);
        // Anything else that is not a quota or outage is a bug in our request,
        // and fails now. Unless we are only here because an earlier model was
        // busy: then a backup's own quirk must not replace the real problem.
        else if (!shouldFailOver(err)) {
          if (!busy) throw err;
          console.error(`[llm] backup model failed, skipping:`, (err as Error).message);
          continue;
        }
        // A 402 is a provider we no longer pay for, not a busy one: it says
        // nothing about whether a later error is a bug.
        if (!gone && statusOf(err) !== 402) busy = true;
        lastErr = err;
        soonest = Math.min(soonest, retryAfterMs(err) ?? Infinity);
      }
    }

    const wait = Math.max(soonest, 500);
    if (waited + wait > maxWaitMs) throw lastErr;
    waited += wait;
    await pause(wait, signal);
  }
}

/**
 * The chat chain as ONE model, falling back on each individual call.
 *
 * Doing it per call matters for tool use. A turn is several calls with tool runs
 * between them; moving the whole turn to the next model re-ran the tools that
 * had already run, including a job search.
 */
export function fallbackModel(chain: ChatModelChoice[]): ProviderModel {
  if (chain.length === 0) {
    throw new Error("No chat-capable API key configured. Set GROQ_API_KEYS (comma-separated) in .env.");
  }
  return wrapLanguageModel({
    model: chain[0].model as ProviderModel,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: ({ params }) =>
        tryInOrder(chain, ({ model }) => (model as ProviderModel).doGenerate(params), params.abortSignal),
    },
  });
}
