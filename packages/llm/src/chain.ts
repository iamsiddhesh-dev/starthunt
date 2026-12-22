// Walking a chain of models until one answers.

import { wrapLanguageModel, type LanguageModel } from "ai";
import { breaker as sharedBreaker, type Breaker } from "./breaker";
import { AttemptTimeout, classifyAttempt, isKeyRejected, retryAfterMs, shouldFailOver, statusOf } from "./errors";
import { guardStream, openStream } from "./stream";
import type { ProviderName } from "./providers";
import { attemptLimit } from "./routes";
import { runAttempt } from "./usage";

export type ProviderModel = ReturnType<typeof wrapLanguageModel>;

export interface ChatModelChoice {
  model: LanguageModel;
  provider: ProviderName;
  /** Names the key in logs (providers.ts keyName). Never the key itself. */
  keyId: string;
  /** What the breaker tracks. An entry without one is never held back. */
  modelId?: string;
}

// The most one call will spend waiting once every model is busy. Chat and rerank
// run inside a 45s turn (app/api/chat/route.ts), so they get the short budget.
// Resume reading and drafts have no turn to fit in, and a failed upload is worse
// than a slow one.
export const CHAT_WAIT_MS = 20_000;
export const OFFLINE_WAIT_MS = 45_000;
/** The longest a reply that has started may go quiet. */
export const STREAM_IDLE_MS = 10_000;

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

// Gives one attempt its own time limit. The listener is added before the call
// starts, so it settles the race before the SDK's own abort error does.
async function withLimit<T>(
  call: (signal?: AbortSignal) => PromiseLike<T>,
  ms: number | undefined,
  outer?: AbortSignal,
): Promise<T> {
  if (!ms && !outer) return call();
  const own = new AbortController();
  const signal = outer ? AbortSignal.any([outer, own.signal]) : own.signal;
  const gaveUp = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const timer = ms ? setTimeout(() => own.abort(new AttemptTimeout(`no answer in ${ms} ms`)), ms) : undefined;
  try {
    return await Promise.race([call(signal), gaveUp]);
  } finally {
    clearTimeout(timer);
  }
}

export interface TryOptions {
  /** The longest one attempt may take, for all entries or for each. */
  attemptMs?: number | ((entryPosition: number) => number);
  /** Null turns the breaker off (for the drill that measures what it saves). */
  breaker?: Breaker | null;
  /** The caller reports success itself: a stream is not a success until it ends. */
  holdSuccess?: boolean;
}

/**
 * Make one model call, trying each entry of a chain in turn.
 *
 * A busy model is left at once, never waited on while another entry is
 * untried: each model has its own rate limit, so the next one can answer now.
 * Only when every entry has failed does this wait, for the shortest delay any
 * provider asked for, and go round again. Callers must pass `maxRetries: 0` to
 * the SDK, or it does its own waiting underneath this, and hand on the signal
 * they are given, which carries both the deadline and the attempt limit.
 *
 * Entries the breaker distrusts are tried last, not dropped: see breaker.ts.
 */
export async function tryInOrder<E extends { keyId: string; modelId?: string }, T>(
  entries: E[],
  call: (entry: E, signal?: AbortSignal) => PromiseLike<T>,
  signal?: AbortSignal,
  maxWaitMs: number = CHAT_WAIT_MS,
  { attemptMs, breaker = sharedBreaker, holdSuccess = false }: TryOptions = {},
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
    // Distrusted entries last. The sort is stable, so the chain's own order
    // holds within each half.
    const held = (e: E) => Number(!!e.modelId && !!breaker?.isOpen(e.keyId, e.modelId));
    const order = [...entries.entries()].sort(([, a], [, b]) => held(a) - held(b));
    for (const [position, entry] of order) {
      signal?.throwIfAborted();
      if (deadKeys.has(entry.keyId)) continue;
      const tracked = breaker && entry.modelId ? { breaker, model: entry.modelId } : null;
      tracked?.breaker.begin(entry.keyId, tracked.model);
      try {
        const result = await runAttempt({ callId, position, round, signal }, () =>
          withLimit((s) => call(entry, s), typeof attemptMs === "function" ? attemptMs(position) : attemptMs, signal),
        );
        if (!holdSuccess) tracked?.breaker.record(entry.keyId, tracked.model, "ok");
        return result;
      } catch (err) {
        if (signal?.aborted) {
          tracked?.breaker.release(entry.keyId, tracked.model);
          throw err;
        }
        tracked?.breaker.record(entry.keyId, tracked.model, classifyAttempt(err), retryAfterMs(err));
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
export function fallbackModel(
  chain: ChatModelChoice[],
  { idleMs = STREAM_IDLE_MS }: { idleMs?: number } = {},
): ProviderModel {
  if (chain.length === 0) {
    throw new Error("No chat-capable API key configured. Set GROQ_API_KEYS (comma-separated) in .env.");
  }
  return wrapLanguageModel({
    model: chain[0].model as ProviderModel,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: ({ params }) =>
        tryInOrder(
          chain,
          ({ model }, abortSignal) => (model as ProviderModel).doGenerate({ ...params, abortSignal }),
          params.abortSignal,
          CHAT_WAIT_MS,
          { attemptMs: (i) => attemptLimit("chat", chain[i].provider) },
        ),
      // A streamed call can only change model until it shows something: after
      // that, another model would add a second half reply to the first. So the
      // attempt limit is the time to the first word or tool call.
      wrapStream: async ({ params }) => {
        const opened = await tryInOrder(
          chain,
          async (entry, abortSignal) => ({
            entry,
            result: await openStream((entry.model as ProviderModel).doStream({ ...params, abortSignal })),
          }),
          params.abortSignal,
          CHAT_WAIT_MS,
          { attemptMs: (i) => attemptLimit("chat", chain[i].provider), holdSuccess: true },
        );
        const { entry, result } = opened;
        return {
          ...result,
          stream: guardStream(result.stream, {
            idleMs,
            signal: params.abortSignal,
            onEnd: (err) => {
              if (!entry.modelId) return;
              if (err === "cancelled") return sharedBreaker.release(entry.keyId, entry.modelId);
              sharedBreaker.record(entry.keyId, entry.modelId, err ? classifyAttempt(err) : "ok");
            },
          }),
        };
      },
    },
  });
}
