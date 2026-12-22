// Which models serve which task.
//
// Each caller names a TASK (not a model). Every task has an ordered chain of
// provider/model steps, tried top to bottom (see TASK_ROUTES):
//   - resumeExtraction: structured facts out of a raw resume.
//   - hardening:        checks and corrects the extracted facts.
//   - rerank:           Stage 3 job matching, in token-safe batches.
//   - draftGeneration:  outreach note text.

import type { ChatModelChoice } from "./chain";
import { clientFor, isOwnKey, keyName, keysFor, type CallerKeys, type ProviderName } from "./providers";

// IMPORTANT: every model named here MUST support enforced json_schema output,
// and must be verified against a REAL schema from this codebase — a toy schema
// proves nothing (a model that passes a flat 4-field probe can still score 0/3
// on the resume schema).
// Do NOT use groq's llama models or qwen: they hard-fail with "does not
// support response format `json_schema`" (only Groq's gpt-oss family supports
// it). That mistake broke draft generation in production — re-verify with
// `npm run probe:providers` before adding a model.
const GROQ_GPT_OSS_120B = "openai/gpt-oss-120b";
// A smaller model with its OWN 8,000 tokens/minute on the same key, which is why
// it is here: when gpt-oss-120b is full, this one still has room. Used for chat
// and, as a backup only, for rerank. Re-measured 2026-12-10 with low reasoning
// effort: 3/3 real 8-job batches fully scored, 22/24 jobs on the same side of
// the 60 cut as 120b, but scores further from 120b's than 120b is from itself.
// It is NOT in the resume chains: 2/3 on the resume schema.
const GROQ_GPT_OSS_20B = "openai/gpt-oss-20b";
// The same open model as Groq's 120b, served by Cloudflare. Same weights, so a
// fallback to it changes speed, not answers.
const WORKERS_AI_GPT_OSS_120B = "@cf/openai/gpt-oss-120b";

export type LlmTask = "resumeExtraction" | "hardening" | "rerank" | "draftGeneration";

export interface ModelStep {
  provider: ProviderName;
  model: string;
}

// Each task gets an ordered CHAIN, tried top to bottom. Steps whose provider
// has no key configured are skipped. A chain (rather than a single fallback)
// means one provider's free-tier quota running dry degrades quality slightly
// instead of failing the request.
export const TASK_ROUTES: Record<LlmTask, ModelStep[]> = {
  resumeExtraction: [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "workersai", model: WORKERS_AI_GPT_OSS_120B },
  ],
  // Non-fatal by design (see hardenResumeFacts).
  hardening: [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "workersai", model: WORKERS_AI_GPT_OSS_120B },
  ],
  rerank: [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "groq", model: GROQ_GPT_OSS_20B },
    { provider: "workersai", model: WORKERS_AI_GPT_OSS_120B },
  ],
  draftGeneration: [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "workersai", model: WORKERS_AI_GPT_OSS_120B },
  ],
};

// The longest one attempt may take, in ms. The limit is there to leave a stuck
// model for another one, so it is tight for Groq, which answers in under 3 s in
// the first traces (22 Dec), and loose for Workers AI. That one is last in every
// chain and several times slower: a re-rank batch took 12 s on a good run and
// more than 20 s on another, and cutting it there lost a third of a search.
// The data is thin: check against `measure:llm` as traffic builds up.
const ATTEMPT_MS: Record<ProviderName, Record<LlmTask | "chat", number>> = {
  groq: { chat: 10_000, rerank: 10_000, resumeExtraction: 20_000, hardening: 20_000, draftGeneration: 20_000 },
  // 25 s is the whole re-rank stage (apps/web/lib/agent/match.ts): never less.
  workersai: { chat: 25_000, rerank: 25_000, resumeExtraction: 45_000, hardening: 45_000, draftGeneration: 40_000 },
};

export const attemptLimit = (task: LlmTask | "chat", provider: ProviderName): number => ATTEMPT_MS[provider][task];

// Per-task request settings.
//
// A rerank batch of 8 jobs cost about 5,000 tokens on gpt-oss-120b, most of the
// output being hidden reasoning, so three batches could not fit in one minute's
// 8,000. Low effort takes a search's output from about 7,700 tokens to 4,600.
// Measured 2026-12-10 on the same batches: low effort differed from the default
// by 9.8 points a job on average, less than two default runs differ from each
// other (13.3).
// Keyed by provider name, so each provider gets the setting: before Phase 1a
// it was only keyed `groq`, and rerank on Cerebras quietly ran at the default.
export const TASK_OPTIONS: Partial<
  Record<LlmTask, Record<ProviderName, { reasoningEffort: "low" }>>
> = {
  rerank: { groq: { reasoningEffort: "low" }, workersai: { reasoningEffort: "low" } },
};

// --- Chat (tool-calling) -----------------------------------------------------
// The conversational agent needs TOOL CALLING, which is a different capability
// from the structured output above and narrows the field sharply:
//   groq gpt-oss-120b       — works (3/3 measured). The chat workhorse.
//   groq gpt-oss-20b        — 3/3 on tools. Same family as the workhorse, its
//                             own token budget.
//   workersai gpt-oss-120b  — last, a backup with its own daily allowance.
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
export function chatModelChain(caller?: CallerKeys): ChatModelChoice[] {
  const steps: ModelStep[] = [
    { provider: "groq", model: GROQ_GPT_OSS_120B },
    { provider: "groq", model: GROQ_GPT_OSS_20B },
    { provider: "workersai", model: WORKERS_AI_GPT_OSS_120B },
  ];
  return steps.flatMap(({ provider, model }) =>
    keysFor(provider, caller).map((key) => ({
      model: clientFor(provider, key, isOwnKey(provider, key, caller))(model),
      provider,
      keyId: keyName(provider, key),
      modelId: model,
    })),
  );
}

/** Which providers in a chain would actually run on the caller's own key. */
export function providersUsingCallerKeys(caller: CallerKeys | undefined): ProviderName[] {
  if (!caller) return [];
  return (Object.keys(caller) as ProviderName[]).filter((p) => caller[p]?.trim());
}
