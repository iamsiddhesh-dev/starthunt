// Where every model call's tokens are counted, and every attempt is recorded.
//
// Every model the app builds is wrapped once, in providers.ts, with
// usageMiddleware below, so a call cannot reach a provider without passing
// through recordUsage on its way back. tryInOrder (chain.ts) runs each try
// inside runAttempt, which is what sees the failures.
//
// Consumers:
//   - one `[llm]` log line per successful call, and one per failed attempt;
//   - global sinks, registered once (the app's local usage file);
//   - sinks registered for the current async scope, which is how a request
//     totals what it spent (the per-user token quota) and traces its attempts.
//
// The scope is AsyncLocalStorage, so a task label or a sink set at the top of a
// request reaches calls made deep inside tools without threading a parameter
// through every function in between.

import { AsyncLocalStorage } from "node:async_hooks";
import type { LanguageModelMiddleware } from "ai";
import { classifyAttempt, statusOf, type AttemptOutcome } from "./errors";

// The provider-level usage shape (LanguageModelV4Usage), stated here so this
// file depends only on `ai`, not on the transitive @ai-sdk/provider package.
interface ProviderUsage {
  inputTokens: { total: number | undefined; cacheRead: number | undefined };
  outputTokens: { total: number | undefined; reasoning: number | undefined };
}

export interface LlmCallUsage {
  task: string;
  provider: string;
  model: string;
  /** All prompt tokens, cached or not. */
  input: number;
  /** The part of `input` the provider served from its prompt cache. */
  cached: number;
  output: number;
  /** The part of `output` spent on hidden reasoning. */
  reasoning: number;
  /** True when the call ran on the caller's own key, not the shared pool. */
  ownKey: boolean;
  /** Groq reports these on every response: per-minute tokens, per-day requests. */
  remainingTokensMinute?: number;
  limitRequestsDay?: number;
  remainingRequestsDay?: number;
}

/** One try at one model. A call that falls back makes several, sharing a callId. */
export interface AttemptEvent {
  callId: string;
  /** Epoch ms when the attempt started. */
  startedAt: number;
  durationMs: number;
  task: string;
  promptId?: string;
  provider: string;
  model: string;
  ownKey: boolean;
  /** Which entry of the chain this was, from 0. */
  position: number;
  /** How many times the whole chain had already been walked. */
  round: number;
  outcome: AttemptOutcome;
  status?: number;
  input?: number;
  cached?: number;
  output?: number;
  reasoning?: number;
}

type Sink = (u: LlmCallUsage) => void;
type AttemptSink = (a: AttemptEvent) => void;

interface Attempt {
  provider?: string;
  model?: string;
  ownKey?: boolean;
  usage?: LlmCallUsage;
}

interface Scope {
  task?: string;
  promptId?: string;
  sinks: Sink[];
  attemptSinks: AttemptSink[];
  attempt?: Attempt;
}

const scope = new AsyncLocalStorage<Scope>();
const globalSinks = new Set<Sink>();

const current = (): Scope => scope.getStore() ?? { sinks: [], attemptSinks: [] };

/** Label every call made inside `fn` with a task name (chat, rerank, ...). */
export function withTask<T>(task: string, fn: () => T, promptId?: string): T {
  const parent = current();
  return scope.run({ ...parent, task, promptId: promptId ?? parent.promptId }, fn);
}

/** Say which version of which prompt the calls inside `fn` send. */
export function withPrompt<T>(promptId: string, fn: () => T): T {
  return scope.run({ ...current(), promptId }, fn);
}

/** Collect every call made inside `fn`, including calls from nested tasks. */
export function withUsageSink<T>(sink: Sink, fn: () => T): T {
  const parent = current();
  return scope.run({ ...parent, sinks: [...parent.sinks, sink] }, fn);
}

/** Collect every attempt made inside `fn`. */
export function withAttemptSink<T>(sink: AttemptSink, fn: () => T): T {
  const parent = current();
  return scope.run({ ...parent, attemptSinks: [...parent.attemptSinks, sink] }, fn);
}

/** For the whole process, not one request. */
export function addGlobalSink(sink: Sink): void {
  globalSinks.add(sink);
}

function deliver<T>(sinks: Iterable<(value: T) => void>, value: T): void {
  for (const sink of sinks) {
    try {
      sink(value);
    } catch (err) {
      // Counting must never fail the call it is counting.
      console.error("[llm] usage sink failed:", err);
    }
  }
}

function headerNumber(headers: Record<string, string | undefined> | undefined, name: string) {
  const raw = headers?.[name];
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function toCallUsage(
  usage: ProviderUsage,
  meta: { provider: string; model: string; ownKey: boolean; task?: string },
  headers?: Record<string, string | undefined>,
): LlmCallUsage {
  return {
    task: meta.task ?? scope.getStore()?.task ?? "chat",
    provider: meta.provider,
    model: meta.model,
    input: usage.inputTokens.total ?? 0,
    cached: usage.inputTokens.cacheRead ?? 0,
    output: usage.outputTokens.total ?? 0,
    reasoning: usage.outputTokens.reasoning ?? 0,
    ownKey: meta.ownKey,
    // Groq's header names. Request headers are per DAY, token headers per
    // MINUTE (console.groq.com/docs/rate-limits).
    remainingTokensMinute: headerNumber(headers, "x-ratelimit-remaining-tokens"),
    limitRequestsDay: headerNumber(headers, "x-ratelimit-limit-requests"),
    remainingRequestsDay: headerNumber(headers, "x-ratelimit-remaining-requests"),
  };
}

export function recordUsage(u: LlmCallUsage): void {
  console.log(
    `[llm] task=${u.task} model=${u.provider}/${u.model} in=${u.input} cached=${u.cached}`,
    `out=${u.output} reasoning=${u.reasoning} own_key=${u.ownKey}`,
  );
  const store = scope.getStore();
  if (store?.attempt) store.attempt.usage = u;
  deliver(globalSinks, u);
  deliver(store?.sinks ?? [], u);
}

/** Run one try of one chain entry, and report how it went. */
export async function runAttempt<T>(
  info: { callId: string; position: number; round: number; signal?: AbortSignal },
  fn: () => PromiseLike<T>,
): Promise<T> {
  const parent = current();
  const attempt: Attempt = {};
  const startedAt = Date.now();

  const report = (outcome: AttemptOutcome, status?: number) => {
    const u = attempt.usage;
    const event: AttemptEvent = {
      callId: info.callId,
      startedAt,
      durationMs: Date.now() - startedAt,
      task: parent.task ?? "chat",
      promptId: parent.promptId,
      provider: attempt.provider ?? "unknown",
      model: attempt.model ?? "unknown",
      ownKey: attempt.ownKey ?? false,
      position: info.position,
      round: info.round,
      outcome,
      status,
      ...(u ? { input: u.input, cached: u.cached, output: u.output, reasoning: u.reasoning } : {}),
    };
    if (outcome !== "ok") {
      console.warn(
        `[llm] attempt failed task=${event.task} model=${event.provider}/${event.model}`,
        `outcome=${outcome} status=${status ?? "none"} ms=${event.durationMs}`,
      );
    }
    deliver(parent.attemptSinks, event);
  };

  try {
    const result = await scope.run({ ...parent, attempt }, async () => await fn());
    report("ok");
    return result;
  } catch (err) {
    report(classifyAttempt(err, info.signal?.aborted), statusOf(err));
    throw err;
  }
}

/** Wraps a model so every call says what it is, and every success is counted. */
export function usageMiddleware(meta: {
  provider: string;
  model: string;
  ownKey: boolean;
}): LanguageModelMiddleware {
  return {
    specificationVersion: "v4",
    wrapGenerate: async ({ doGenerate }) => {
      const attempt = scope.getStore()?.attempt;
      if (attempt) Object.assign(attempt, meta);
      const result = await doGenerate();
      recordUsage(toCallUsage(result.usage, meta, result.response?.headers));
      return result;
    },
  };
}
