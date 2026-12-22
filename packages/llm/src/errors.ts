// What a failed model call means.

import { NoObjectGeneratedError } from "ai";

export type AttemptOutcome =
  | "ok"
  | "busy"
  | "server"
  | "network"
  | "timeout"
  | "key"
  | "payment"
  | "gone"
  | "schema"
  | "bug";

export function statusOf(err: unknown): number | undefined {
  const e = err as { statusCode?: unknown; status_code?: unknown } | null | undefined;
  const status = e?.statusCode ?? e?.status_code;
  return typeof status === "number" ? status : undefined;
}

// An error sent inside a stream is a plain object, not an Error.
const messageOf = (err: unknown) => {
  const message = (err as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : String(err);
};

/**
 * A reply that broke after the provider accepted the request: an error sent
 * inside the stream, or a connection that dropped. The status is the provider's
 * when it sent one.
 */
export class StreamFailure extends Error {
  override name = "StreamFailure";
  statusCode?: number;
  constructor(cause: unknown) {
    super(`the model's stream failed: ${messageOf(cause)}`, { cause });
    this.statusCode = statusOf(cause);
  }
}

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
  const status = statusOf(err);
  if (status !== undefined && (status === 402 || status === 429 || status >= 500)) return true;

  // Named conditions only — no bare `5\d\d`. A raw three-digit match reads
  // "prompt is 512 tokens over the window" as a server outage, which would put
  // a rate-limit apology in front of a user whose real problem is something
  // else entirely. If a genuine 5xx has no status attached, it says what it is
  // in words.
  return /\b402\b|\b429\b|quota|rate.?limit|payment required|RESOURCE_EXHAUSTED|high demand|overload|at capacity|temporarily unavailable|service unavailable|internal server error|bad gateway|gateway timeout|try again later/i.test(
    messageOf(err),
  );
}

// A key the provider refuses (401/403) is not a code bug and not a quota — it's
// one dead entry in a pool, and the next entry may well be fine. It is still a
// misconfiguration somebody has to fix, so callers log it loudly.
export function isKeyRejected(err: unknown): boolean {
  const status = statusOf(err);
  return status === 401 || status === 403 || /invalid api key|unauthorized|forbidden/i.test(messageOf(err));
}

// Groq's strict json_schema mode returns a 400 "Failed to validate JSON" when
// the model can't satisfy the schema. Like NoObjectGeneratedError that's a
// capability limit rather than a bad request.
const SCHEMA_FAILURE = /failed to validate json|failed_generation|does not support response format/i;

export const isSchemaFailure = (err: unknown) =>
  NoObjectGeneratedError.isInstance(err) || err instanceof EmptyReply || SCHEMA_FAILURE.test(messageOf(err));

/** The model answered with nothing where words were the whole job. */
export class EmptyReply extends Error {}

/** We stopped waiting for one attempt. The caller's own deadline is not this. */
export class AttemptTimeout extends Error {
  override name = "TimeoutError";
}

// What the AI SDK and undici say when the request never got an HTTP answer.
const NETWORK_FAILURE = /cannot connect to api|fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|other side closed|\bterminated\b/i;

export const isNetworkFailure = (err: unknown) => statusOf(err) === undefined && NETWORK_FAILURE.test(messageOf(err));

// Reasons to move to the next step in a chain: a quota/server outage, or the
// model failing to produce schema-valid output. The latter can mean a genuine
// prompt bug, but it also happens when a model doesn't truly enforce
// json_schema — so retrying on the next provider is the right call. If it IS a
// prompt bug, every step fails and the last error surfaces.
// A genuine code bug must throw on the first hop instead of being retried down
// the chain and surfacing as a quota problem.
export function shouldFailOver(err: unknown): boolean {
  return (
    looksLikeQuotaOrServerError(err) ||
    isSchemaFailure(err) ||
    isNetworkFailure(err) ||
    err instanceof AttemptTimeout ||
    err instanceof StreamFailure
  );
}

// How long the provider asked us to wait, or null if it did not say.
export function retryAfterMs(err: unknown): number | null {
  const header = (err as { responseHeaders?: Record<string, string> })?.responseHeaders?.["retry-after"];
  const seconds = Number(header);
  if (header && Number.isFinite(seconds)) return seconds * 1000;

  const m = messageOf(err).match(/(?:retry|try again) in\s*(?:(\d+)m\s*)?([\d.]+)s/i);
  if (m) return (Number(m[1] ?? 0) * 60 + Number(m[2])) * 1000;

  // A server error clears by itself often enough to be worth one short pause.
  const status = statusOf(err);
  return status !== undefined && status >= 500 ? 2000 : null;
}

/** The label recorded for a failed attempt. `aborted` is the caller's own deadline. */
export function classifyAttempt(err: unknown, aborted = false): AttemptOutcome {
  const name = err instanceof Error ? err.name : "";
  if (aborted || name === "AbortError" || name === "TimeoutError") return "timeout";
  const status = statusOf(err);
  if (status === 429) return "busy";
  if (status === 402) return "payment";
  if (status === 404) return "gone";
  if (isKeyRejected(err)) return "key";
  if (status !== undefined && status >= 500) return "server";
  if (isSchemaFailure(err)) return "schema";
  if (isNetworkFailure(err)) return "network";
  if (looksLikeQuotaOrServerError(err)) return "busy";
  return err instanceof StreamFailure ? "server" : "bug";
}
