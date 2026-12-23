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
import { classifyAttempt, statusOf, StreamFailure, type AttemptOutcome } from "./errors";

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
  /** Streamed calls only: how long until the first word or tool call. */
  firstMs?: number;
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
  /** Set by a streamed call: how it ended, once it has. */
  stream?: Promise<StreamEnd>;
}

interface StreamEnd {
  outcome: AttemptOutcome;
  status?: number;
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
  task?: string,
): LlmCallUsage {
  return {
    task: meta.task ?? task ?? scope.getStore()?.task ?? "chat",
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

  let firstMs: number | undefined;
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
      firstMs,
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
    // A stream has only started: its tokens and its outcome come at the end.
    if (attempt.stream) {
      firstMs = Date.now() - startedAt;
      void attempt.stream.then((end) => report(end.outcome, end.status));
    } else {
      report("ok");
    }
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
    wrapStream: async ({ doStream, params }) => {
      // Kept now: the stream is read later, from wherever the reader happens to be.
      const store = current();
      if (store.attempt) Object.assign(store.attempt, meta);
      const { stream, ...rest } = await doStream();

      let settle: (end: StreamEnd) => void = () => {};
      if (store.attempt) store.attempt.stream = new Promise((resolve) => (settle = resolve));
      let failure: StreamEnd | undefined;
      const failed = (err: unknown): StreamEnd => ({
        outcome: classifyAttempt(err, params.abortSignal?.aborted),
        status: statusOf(err),
      });

      const reader = stream.getReader();
      return {
        ...rest,
        stream: new ReadableStream({
          async pull(controller) {
            let next: Awaited<ReturnType<typeof reader.read>>;
            try {
              next = await reader.read();
            } catch (err) {
              settle(failed(err));
              controller.error(err);
              return;
            }
            if (next.done) {
              settle(failure ?? { outcome: "ok" });
              controller.close();
              return;
            }
            const part = next.value;
            if (part.type === "error") failure = failed(new StreamFailure(part.error));
            if (part.type === "finish") {
              const usage = toCallUsage(part.usage, meta, rest.response?.headers, store.task);
              scope.run(store, () => recordUsage(usage));
            }
            controller.enqueue(part);
          },
          async cancel(reason) {
            settle({ outcome: "timeout" });
            await reader.cancel(reason).catch(() => {});
          },
        }),
      };
    },
  };
}
