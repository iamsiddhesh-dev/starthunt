// Single choke point for every LLM/embedding call in the app.
//
// Each caller names a TASK (not a model). Every task has its own primary +
// fallback provider/model pair, picked for that task's quality/latency/free-tier
// needs (see REVISED-PLAN.md §3 and the per-task table in the repo notes):
//   - resumeExtraction — structured facts out of a raw resume. Cerebras
//     gpt-oss-120b (fastest free-tier inference) -> Groq -> Gemini Flash last.
//   - hardening         — validates/corrects already-extracted facts (catches
//     e.g. a job mislabeled as a project). Groq -> Cerebras -> Gemini.
//   - rerank            — Stage 3 job matching. Run in token-safe batches (see
//     lib/agent/match.ts, which is what stops a Groq TPM cap from crashing the
//     whole rerank again). Cerebras -> Groq -> Gemini.
//   - draftGeneration   — outreach note text. Groq -> Cerebras -> Gemini.
//
// EMBEDDINGS -> Cohere (embed-v4.0, 1024-dim), unrelated to the task routing
// above (Groq/Cerebras have no embedding endpoint).

import { createHash } from "node:crypto";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateObject, NoObjectGeneratedError, type LanguageModel, wrapLanguageModel } from "ai";
import type { ZodTypeAny, z } from "zod";
import { readCache, writeCache } from "./cache";
import { usageMiddleware, withTask } from "./usage";

// --- Multi-key pools ---------------------------------------------------------
// Free-tier caps are PER KEY (per account), so the single highest-leverage
// scaling knob is more keys from separate accounts: 3 Groq keys is 3x the
// tokens-per-minute, 3 Gemini keys is 3x the (tiny) 20-requests-per-day.
//
// Each provider reads a comma-separated list, falling back to the original
// single-key name so existing .env files keep working:
//   GROQ_API_KEYS=key1,key2,key3     (or GROQ_API_KEY=key1)
//   GEMINI_API_KEYS=...              (or GEMINI_API_KEY=...)
//   CEREBRAS_API_KEYS=...            (or CEREBRAS_API_KEY=...)
export type ProviderName = "google" | "groq" | "cerebras";

const KEY_ENV: Record<ProviderName, [plural: string, singular: string]> = {
  google: ["GEMINI_API_KEYS", "GEMINI_API_KEY"],
  groq: ["GROQ_API_KEYS", "GROQ_API_KEY"],
  cerebras: ["CEREBRAS_API_KEYS", "CEREBRAS_API_KEY"],
};

/**
 * A caller's OWN provider keys, if they brought any (SCALE-PLAN Phase D.1).
 *
 * Structurally identical to lib/keys/store.ts's UserKeyring, declared here so
 * lib/llm does not import from lib/keys — the dependency runs the other way,
 * and lib/llm must stay usable from scripts that have no user at all.
 */
export type CallerKeys = Partial<Record<ProviderName, string>>;

// The shared, app-owned pool: a comma-separated env var per provider, falling
// back to the original single-key name.
function sharedKeys(provider: ProviderName): string[] {
  const [plural, singular] = KEY_ENV[provider];
  const raw = `${process.env[plural] ?? ""},${process.env[singular] ?? ""}`;
  // De-duplicate so listing the same key in both vars doesn't waste an attempt.
  return [...new Set(raw.split(",").map((k) => k.trim()).filter(Boolean))];
}

/**
 * Which keys to try for a provider, in order.
 *
 * With no caller keys this is exactly what it always was: the shared env pool.
 *
 * When the caller HAS a key for this provider, it is used EXCLUSIVELY — the
 * shared pool is not appended as a fallback, and that is the whole point rather
 * than an oversight. SCALE-PLAN: "if the caller has their own key, use it
 * exclusively so their usage never touches the shared pool." A fallback would
 * quietly undo it: the heaviest users are exactly the ones who hit their own
 * limit, so falling through would put the heaviest load back on the shared
 * quota precisely when it is scarcest, and their turns would still succeed, so
 * nobody would ever notice it happening.
 *
 * A caller with a Groq key but no Cerebras key still uses the shared pool for
 * Cerebras steps. Per provider, not all-or-nothing — anything else would mean
 * bringing one key silently disabled the providers they did not bring one for.
 */
function keysFor(provider: ProviderName, caller?: CallerKeys): string[] {
  const own = caller?.[provider]?.trim();
  if (own) return [own];
  return sharedKeys(provider);
}

// Provider clients are keyed by API key so each key gets its own client, built
// once and reused across requests.
const clientCache = new Map<string, (model: string) => LanguageModel>();

// Whether this key is the caller's own rather than one from the shared pool.
// Recorded on every call so token use can be charged to the right budget.
function isOwnKey(provider: ProviderName, apiKey: string, caller?: CallerKeys): boolean {
  return caller?.[provider]?.trim() === apiKey;
}

// Every model the app uses is built here, and every one is wrapped so its token
// use is recorded (lib/llm/usage.ts). Nothing reaches a provider unmetered.
function clientFor(provider: ProviderName, apiKey: string, ownKey = false): (model: string) => LanguageModel {
  const base = rawClientFor(provider, apiKey);
  return (model: string) =>
    wrapLanguageModel({
      model: base(model) as ProviderModel,
      middleware: usageMiddleware({ provider, model, ownKey }),
    });
}

function rawClientFor(provider: ProviderName, apiKey: string): (model: string) => LanguageModel {
  const cacheKey = `${provider}:${apiKey}`;
  let client = clientCache.get(cacheKey);
  if (!client) {
    client =
      provider === "google"
        ? createGoogleGenerativeAI({ apiKey })
        : provider === "groq"
          ? createGroq({ apiKey })
          : // Cerebras exposes an OpenAI-compatible endpoint (cloud.cerebras.ai).
            // supportsStructuredOutputs is REQUIRED: without it the compat
            // provider downgrades to `response_format: json_object` and merely
            // describes the schema in the prompt, which the model then fails to
            // follow on anything non-trivial (measured 0/3 on our real
            // schemas). Cerebras does accept strict `json_schema` natively —
            // verified against the raw REST API — and scores reliably with it.
            createOpenAICompatible({
              name: "cerebras",
              baseURL: "https://api.cerebras.ai/v1",
              apiKey,
              supportsStructuredOutputs: true,
            });
    clientCache.set(cacheKey, client);
  }
  return client;
}

// Rotating start offset per provider, so consecutive requests don't all hammer
// key #1 and leave the rest idle. Advanced once per call, not per retry.
const rotation: Record<ProviderName, number> = { google: 0, groq: 0, cerebras: 0 };

function nextStart(provider: ProviderName, keyCount: number): number {
  const i = rotation[provider] % keyCount;
  rotation[provider] = (rotation[provider] + 1) % keyCount;
  return i;
}

// "gemini-2.5-flash" was rejected live: "no longer available to new users"
// for a freshly created API key (Google model lifecycle, not our bug — see
// REVISED-PLAN.md §3 free-tier-quotas-move warning). Use the rolling alias so
// this doesn't need touching again every time Google retires a pinned version.
// IMPORTANT: every model named here MUST support enforced json_schema output,
// and must be verified against a REAL schema from this codebase — a toy schema
// proves nothing (a model that passes a flat 4-field probe can still score 0/3
// on the resume schema).
// Do NOT use groq's llama-3.3-70b-versatile / llama-3.1-8b-instant /
// qwen3.6-27b here: they hard-fail with "does not support response format
// `json_schema`" (only Groq's gpt-oss family supports it). That mistake broke
// draft generation in production — re-verify with a probe before adding a model.
const GEMINI_FLASH = "gemini-flash-latest";
const GROQ_GPT_OSS_120B = "openai/gpt-oss-120b";
// Cerebras' available model set varies by account/tier — gpt-oss-120b is what
// this key has access to (verified via GET /v1/models); llama-3.3-70b 404'd.
const CEREBRAS_GPT_OSS_120B = "gpt-oss-120b";
// A smaller model with its OWN 8,000 tokens/minute on the same key, which is why
// it is here: when gpt-oss-120b is full, this one still has room. Used for chat
// and, as a backup only, for rerank. Re-measured 2026-12-10 with low reasoning
// effort: 3/3 real 8-job batches fully scored, 22/24 jobs on the same side of
// the 60 cut as 120b, but scores further from 120b's than 120b is from itself.
// It is NOT in the resume chains: 2/3 on the resume schema.
//
// Not Meta's llama models: Groq is decommissioning them. qwen3.6-27b was here
// and Groq retired it.
const GROQ_GPT_OSS_20B = "openai/gpt-oss-20b";

export type LlmTask = "resumeExtraction" | "hardening" | "rerank" | "draftGeneration";

interface ModelStep {
  provider: ProviderName;
  model: string;
}

// Each task gets an ordered CHAIN, tried top to bottom. Steps whose provider
// has no key configured are skipped. A chain (rather than a single fallback)
// means one provider's free-tier quota running dry degrades quality slightly
// instead of failing the request.
const TASK_ROUTES: Record<LlmTask, ModelStep[]> = {
  resumeExtraction: [
    { provider: "cerebras", model: CEREBRAS_GPT_OSS_120B },
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "google", model: GEMINI_FLASH },
  ],
  // Non-fatal by design (see hardenResumeFacts) — leads with Groq since it's
  // the least quality-critical task.
  hardening: [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "cerebras", model: CEREBRAS_GPT_OSS_120B },
    { provider: "google", model: GEMINI_FLASH },
  ],
  rerank: [
    { provider: "cerebras", model: CEREBRAS_GPT_OSS_120B },
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "groq", model: GROQ_GPT_OSS_20B },
    { provider: "google", model: GEMINI_FLASH },
  ],
  draftGeneration: [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "cerebras", model: CEREBRAS_GPT_OSS_120B },
    { provider: "google", model: GEMINI_FLASH },
  ],
};

// Per-task request settings.
//
// A rerank batch of 8 jobs cost about 5,000 tokens on gpt-oss-120b, most of the
// output being hidden reasoning, so three batches could not fit in one minute's
// 8,000. Low effort takes a search's output from about 7,700 tokens to 4,600.
// Measured 2026-12-10 on the same batches: low effort differed from the default
// by 9.8 points a job on average, less than two default runs differ from each
// other (13.3).
const TASK_OPTIONS: Partial<Record<LlmTask, { groq: { reasoningEffort: "low" } }>> = {
  rerank: { groq: { reasoningEffort: "low" } },
};

// Exported so the chat route can tell "every free key is tapped" apart from a
// real bug and say the honest thing about it, rather than showing a stack trace.
//
// The HTTP status is checked FIRST because it is the fact; the text is a guess.
// Matching `/5\d\d/` against a message was both too loose (any "512 tokens"
// reads as a server error) and too tight — Groq's real overload message is
// "This model is currently experiencing high demand", which contains no code,
// no "quota" and no "rate limit", and so was being reported to users as an
// unexplained glitch when it is exactly the capacity problem we have honest
// copy for. Seen live on 2026-08-14.
//
// 402 added 2026-08-19 after a live incident: a provider returned Payment
// Required (a capacity-tier gate, not a real bill — nobody's card is ever
// charged for this app's own usage), it fell through this check unrecognized,
// shouldFailOver() therefore said "real bug, don't retry", extractStructured
// threw on the FIRST hop instead of walking the rest of the chain, and
// lib/agent/match.ts's Stage-3 mapLimit call had no per-batch isolation — so
// one provider's 402 killed the entire search and threw out of searchJobs's
// tool call uncaught. The AI SDK catches an uncaught tool execution error and
// hands the raw text back to the MODEL as the tool's result (verified against
// node_modules/ai/dist/index.js's executeToolCall), and with nothing telling
// it what a raw tool failure means, it improvised — telling a real user their
// search API "spat a payment required error" and then, disastrously,
// recommending they search Wellfound instead. For a product whose entire
// point is its own job database, an agent that free-associates its way to a
// competitor's product is close to the worst failure this codebase can have.
// The other two fixes for the same incident are in lib/agent/match.ts (batch
// isolation) and lib/chat/agent.ts (searchJobs never lets an exception reach
// the model raw, and the prompt now says explicitly never to name another
// job board under any circumstance).
export function looksLikeQuotaOrServerError(err: unknown): boolean {
  const status = (err as { statusCode?: number })?.statusCode;
  if (typeof status === "number" && (status === 402 || status === 429 || status >= 500)) return true;

  // Named conditions only — no bare `5\d\d`. A raw three-digit match reads
  // "prompt is 512 tokens over the window" as a server outage, which would put
  // a rate-limit apology in front of a user whose real problem is something
  // else entirely. If a genuine 5xx has no status attached, it says what it is
  // in words.
  const msg = err instanceof Error ? err.message : String(err);
  return /\b402\b|\b429\b|quota|rate.?limit|payment required|RESOURCE_EXHAUSTED|high demand|overload|at capacity|temporarily unavailable|service unavailable|internal server error|bad gateway|gateway timeout|try again later/i.test(
    msg,
  );
}

// A key the provider refuses (401/403) is not a code bug and not a quota — it's
// one dead entry in a pool, and the next entry may well be fine. It is still a
// misconfiguration somebody has to fix, so callers log it loudly.
//
// Lives here rather than in lib/chat because it is a statement about a
// provider's response, exactly like shouldFailOver above, and because BOTH
// chain walkers need it: tryInOrder and summarizeTurns, over chains where one
// bad key appears once per model.
export function isKeyRejected(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { statusCode?: number })?.statusCode;
  return status === 401 || status === 403 || /invalid api key|unauthorized|forbidden/i.test(msg);
}

// Reasons to move to the next step in a chain: a quota/server outage, or the
// model failing to produce schema-valid output. The latter can mean a genuine
// prompt bug, but it also happens when a model doesn't truly enforce
// json_schema — so retrying on the next provider is the right call. If it IS a
// prompt bug, every step fails and the last error surfaces.
// A genuine code bug must throw on the first hop instead of being retried down
// the chain and surfacing as a quota problem.
export function shouldFailOver(err: unknown): boolean {
  if (looksLikeQuotaOrServerError(err) || NoObjectGeneratedError.isInstance(err)) return true;
  // Groq's strict json_schema mode returns a 400 "Failed to validate JSON" when
  // the model can't satisfy the schema. Like NoObjectGeneratedError that's a
  // capability limit rather than a bad request, so another model deserves a go.
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to validate json|failed_generation|does not support response format/i.test(msg);
}

// How long the provider asked us to wait, or null if it did not say.
function retryAfterMs(err: unknown): number | null {
  const header = (err as { responseHeaders?: Record<string, string> })?.responseHeaders?.["retry-after"];
  const seconds = Number(header);
  if (header && Number.isFinite(seconds)) return seconds * 1000;

  const msg = err instanceof Error ? err.message : String(err);
  const m = msg.match(/(?:retry|try again) in\s*(?:(\d+)m)?\s*([\d.]+)s/i);
  if (m) return (Number(m[1] ?? 0) * 60 + Number(m[2])) * 1000;

  // A server error clears by itself often enough to be worth one short pause.
  const status = (err as { statusCode?: number })?.statusCode;
  return typeof status === "number" && status >= 500 ? 2000 : null;
}

// The most one call will spend waiting once every model is busy. Chat and rerank
// run inside a 45s turn (app/api/chat/route.ts), so they get the short budget.
// Resume reading and drafts have no turn to fit in, and a failed upload is worse
// than a slow one.
const CHAT_WAIT_MS = 20_000;
const OFFLINE_WAIT_MS = 45_000;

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
  let lastErr: unknown;
  let waited = 0;
  let busy = false;

  for (;;) {
    let soonest = Infinity;
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (deadKeys.has(entry.keyId)) continue;
      try {
        return await call(entry);
      } catch (err) {
        if (isKeyRejected(err)) {
          deadKeys.add(entry.keyId);
          console.error(`[llm] provider rejected key ${entry.keyId}. Check the provider key env vars.`);
          // Kept only if nothing better turns up: "busy" says more than this.
          lastErr ??= err;
          continue;
        }
        // 404 is a model that has been retired. It must not stop the chain.
        const gone = (err as { statusCode?: number })?.statusCode === 404;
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
        if (!gone && (err as { statusCode?: number })?.statusCode !== 402) busy = true;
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

// Structured generation, routed by task.
//
// The chain is the task's models, best fit first, and within each model every
// key for its provider. A rate limit is per key, so another key for the same
// model is better than a weaker model. tryInOrder walks it.
//
// cacheTtlMs, when set, checks/writes a DB cache keyed on (task, sha256 of
// cacheScope + the exact prompt) before/after the chain — see lib/llm/cache.ts for why this
// exists instead of more API keys. Omit it for prompts that are expected to
// differ every call (e.g. draft generation's correction-retry loop), where a
// cache would never hit and is pure overhead.
export async function extractStructured<S extends ZodTypeAny>(params: {
  task: LlmTask;
  prompt: string;
  schema: S;
  // The caller's own provider keys, when they have brought some. Optional
  // everywhere, so the offline scripts and the harvester keep working with no
  // user in scope at all.
  //
  // The cache is not keyed on this: whose key paid does not change the answer.
  // It IS keyed on cacheScope, which is whose data the question is about.
  caller?: CallerKeys;
  // Give up when this fires, including any wait for a busy model.
  signal?: AbortSignal;
} & (
  | { cacheTtlMs: number; cacheScope: string }
  | { cacheTtlMs?: never; cacheScope?: never }
)): Promise<z.infer<S>> {
  if (params.cacheTtlMs) {
    const cached = await readCache(params.cacheScope, params.task, params.prompt, params.cacheTtlMs);
    // Re-validate through the current zod schema rather than trusting the
    // stored shape blindly — guards against a schema change since the row was
    // written.
    if (cached) {
      const parsed = params.schema.safeParse(cached);
      if (parsed.success) return parsed.data as z.infer<S>;
    }
  }

  const chain = TASK_ROUTES[params.task]
    .map((step) => ({ step, keys: keysFor(step.provider, params.caller) }))
    .filter(({ keys }) => keys.length > 0);

  if (chain.length === 0) {
    throw new Error(
      `No API key configured for any provider in the "${params.task}" chain. Set GROQ_API_KEYS, GEMINI_API_KEYS, or CEREBRAS_API_KEYS (comma-separated).`,
    );
  }

  const entries = chain.flatMap(({ step, keys }) => {
    const start = nextStart(step.provider, keys.length);
    return keys.map((_, n) => {
      const apiKey = keys[(start + n) % keys.length];
      return { step, apiKey, keyId: keyFingerprint(step.provider, apiKey) };
    });
  });

  const object = await withTask(params.task, () => tryInOrder(entries, async ({ step, apiKey }) => {
    const result = await generateObject({
      model: clientFor(step.provider, apiKey, isOwnKey(step.provider, apiKey, params.caller))(step.model),
      schema: params.schema,
      prompt: params.prompt,
      providerOptions: TASK_OPTIONS[params.task],
      abortSignal: params.signal,
      maxRetries: 0,
    });
    return result.object;
  }, params.signal, params.task === "rerank" ? CHAT_WAIT_MS : OFFLINE_WAIT_MS));
  if (params.cacheTtlMs) await writeCache(params.cacheScope, params.task, params.prompt, object);
  return object as z.infer<S>;
}

// --- Chat (tool-calling) -----------------------------------------------------
// The conversational agent needs TOOL CALLING, which is a different capability
// from the structured output above and narrows the field sharply:
//   groq gpt-oss-120b       — works (3/3 measured). The chat workhorse.
//   groq gpt-oss-20b        — 3/3 on tools. Same family as the workhorse, its
//                             own token budget.
//   cerebras                — rejects tool definitions outright (400). Excluded.
//   google gemini           — capable, but 20 requests/DAY per key is nowhere
//                             near enough for a loop that fires on every
//                             message. Kept as a last-ditch backstop only.
//
// GROQ'S FREE-TIER TOKEN LIMITS ARE PER MODEL, NOT PER KEY — and not per model
// FAMILY either. Measured against the live key by reading the x-ratelimit
// headers: spending 2,977 tokens on gpt-oss-120b took its remaining-tokens down
// by exactly that, while the other models moved by 0. Each carries its own
// 8,000 TPM.
//
// So two Groq models on one key are 16,000 TPM, twice the capacity, without a
// new provider, a new account, or anyone's credit card.
//
// Ordered by quality, not by budget: each step is only reached once the one
// above it is throttled.
//
// Re-verify any change here with `npm run probe:providers -- groq`.
//
// Returns a ready-to-try list: every key of the preferred model first, then the
// next. The caller walks it until one succeeds.
// `caller` carries the user's own keys when they have brought any. This is the
// path BYOK matters most for by a wide margin: chat is what the TPM ceiling
// actually binds, and a user on their own Groq key gets the whole 16k TPM of
// their own account instead of queueing behind everyone else for ours.
//
// Each entry carries a `keyId`, and that is load-bearing rather than
// diagnostic. THE SAME KEY NOW APPEARS ONCE PER MODEL in this chain, so a key
// the provider rejects outright gets retried once per model in a single turn, at a
// full network round trip each. That is not hypothetical: within an hour of
// this chain going from one groq model to three, production had an invalid key
// at the front of the pool and every turn paid a 401 on gpt-oss-120b, then
// gpt-oss-20b, then qwen3.6-27b before reaching a working key — enough dead
// time to push search turns past the 45s deadline, which users saw as "that one
// took way too long so i bailed on it". tryInOrder uses keyId to skip a dead
// key's remaining entries without spending the round trip.
export interface ChatModelChoice {
  model: LanguageModel;
  provider: ProviderName;
  /** Stable per-key fingerprint. Safe to log — a hash, never the key. */
  keyId: string;
}

// Short, stable, and NOT the key. Only used to tell entries in one chain apart
// and to name a dead key in a log line without printing a credential.
function keyFingerprint(provider: ProviderName, key: string): string {
  return `${provider}:${createHash("sha256").update(key).digest("hex").slice(0, 8)}`;
}

export function chatModelChain(caller?: CallerKeys): ChatModelChoice[] {
  const steps: ModelStep[] = [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "groq", model: GROQ_GPT_OSS_20B },
    { provider: "google", model: GEMINI_FLASH },
  ];
  return steps.flatMap(({ provider, model }) =>
    keysFor(provider, caller).map((key) => ({
      model: clientFor(provider, key, isOwnKey(provider, key, caller))(model),
      provider,
      keyId: keyFingerprint(provider, key),
    })),
  );
}

type ProviderModel = ReturnType<typeof wrapLanguageModel>;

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

/** Which providers in a chain would actually run on the caller's own key. */
export function providersUsingCallerKeys(caller: CallerKeys | undefined): ProviderName[] {
  if (!caller) return [];
  return (Object.keys(caller) as ProviderName[]).filter((p) => caller[p]?.trim());
}

// --- Embeddings (Cohere) -----------------------------------------------------
// Direct REST call (thin fetch client, no extra dependency). Cohere's free trial
// key needs no payment method and allows 2,000 inputs/min — orders of magnitude
// above Voyage's no-card 3 RPM, which was too fragile to warm the corpus while
// anything else touched the key. embed-v4.0 at output_dimension 1024 matches our
// vector(1024) columns. Profile and job embeddings MUST use the same model +
// dimension to be comparable; both go through here.
// Trial cap: 1,000 API calls/month — the full ~15k corpus is ~162 calls (96
// texts each), so plenty of headroom for incremental re-runs + profile builds.

const COHERE_URL = "https://api.cohere.com/v2/embed";
// `||` not `??`: an empty-string env var (COHERE_MODEL= in .env) must still fall
// back to the default, not send a blank model.
const COHERE_MODEL = process.env.COHERE_MODEL || "embed-v4.0";
const COHERE_DIM = 1024;
const COHERE_BATCH = 96; // Cohere's hard max texts per request

type InputType = "query" | "document";

interface CohereResponse {
  embeddings: { float: number[][] };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cohereEmbedBatch(texts: string[], inputType: InputType): Promise<number[][]> {
  const maxRetries = 6;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(COHERE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.COHERE_API_KEY}`,
      },
      body: JSON.stringify({
        model: COHERE_MODEL,
        texts,
        input_type: inputType === "query" ? "search_query" : "search_document",
        output_dimension: COHERE_DIM,
        embedding_types: ["float"],
      }),
    });

    if (res.ok) {
      const json = (await res.json()) as CohereResponse;
      return json.embeddings.float;
    }

    // 429 (rate limit) / 5xx are transient — honor Retry-After, else backoff.
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const ra = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(2000 * 2 ** attempt, 30000);
      await sleep(wait);
      continue;
    }

    const body = await res.text().catch(() => "");
    throw new Error(`Cohere embeddings ${res.status}: ${body.slice(0, 300)}`);
  }
}

// Embed a batch of texts. `inputType` maps to Cohere's asymmetric-retrieval
// types: the job corpus is "document" (search_document), the profile (which we
// match against the corpus) is "query" (search_query).
export async function embedTexts(
  texts: string[],
  inputType: InputType = "document",
): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += COHERE_BATCH) {
    const vecs = await cohereEmbedBatch(texts.slice(i, i + COHERE_BATCH), inputType);
    out.push(...vecs);
  }
  return out;
}
