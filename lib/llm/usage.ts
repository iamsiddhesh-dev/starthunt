// Where every model call's tokens are counted.
//
// Before this file only the chat turn's total was logged (lib/chat/agent.ts),
// so resume reading, hardening, re-rank and summaries spent tokens nobody could
// see. Every model the app builds is wrapped once, in lib/llm/index.ts, with
// usageMiddleware below, so a call cannot reach a provider without passing
// through recordUsage on its way back.
//
// Three consumers:
//   - one `[llm]` log line per call, which puts real numbers in the Vercel logs;
//   - an optional JSONL file for scripts/measure-tokens.ts (never in production);
//   - sinks registered for the current async scope, which is how a request
//     totals what it spent (the per-user token quota in lib/usage/quota.ts).
//
// The scope is AsyncLocalStorage, so a task label or a sink set at the top of a
// request reaches calls made deep inside tools without threading a parameter
// through every function in between.

import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync } from "node:fs";
import type { LanguageModelMiddleware } from "ai";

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

type Sink = (u: LlmCallUsage) => void;

interface Scope {
  task?: string;
  sinks: Sink[];
}

const scope = new AsyncLocalStorage<Scope>();

/** Label every call made inside `fn` with a task name (chat, rerank, ...). */
export function withTask<T>(task: string, fn: () => T): T {
  const parent = scope.getStore();
  return scope.run({ task, sinks: parent?.sinks ?? [] }, fn);
}

/** Collect every call made inside `fn`, including calls from nested tasks. */
export function withUsageSink<T>(sink: Sink, fn: () => T): T {
  const parent = scope.getStore();
  return scope.run({ task: parent?.task, sinks: [...(parent?.sinks ?? []), sink] }, fn);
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

  // For scripts/measure-tokens.ts --live, which reads what the dev server spent.
  // Never in production: a file write per call on a serverless function is
  // pointless, and the path would be whatever the env said.
  const file = process.env.LLM_USAGE_LOG;
  if (file && process.env.NODE_ENV !== "production") {
    try {
      appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...u })}\n`);
    } catch (err) {
      console.error("[llm] could not write usage log:", err);
    }
  }

  for (const sink of scope.getStore()?.sinks ?? []) {
    try {
      sink(u);
    } catch (err) {
      // Counting must never fail the call it is counting.
      console.error("[llm] usage sink failed:", err);
    }
  }
}

/** Wraps a model so every successful call is recorded. Failed calls spend nothing we can see. */
export function usageMiddleware(meta: {
  provider: string;
  model: string;
  ownKey: boolean;
}): LanguageModelMiddleware {
  return {
    specificationVersion: "v4",
    wrapGenerate: async ({ doGenerate }) => {
      const result = await doGenerate();
      recordUsage(toCallUsage(result.usage, meta, result.response?.headers));
      return result;
    },
  };
}
