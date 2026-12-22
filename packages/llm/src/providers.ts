// Keys and clients for the providers.
//
// Why only these two (Phase 1a, 2026-12-10):
//   - groq: gpt-oss-120b and gpt-oss-20b, free, does not train on API data.
//   - workersai: Cloudflare Workers AI, gpt-oss-120b, free 10,000 neurons a
//     day, does not train on customer content. The backup for every chain.
// Cerebras left because it has no free plan any more (it answers 402). Gemini
// left because its free plan lets Google use prompts to improve its products,
// with human reviewers, and every chain here carries resume or profile data.

import { createGroq } from "@ai-sdk/groq";
import { wrapLanguageModel, type LanguageModel } from "ai";
import type { ProviderModel } from "./chain";
import { usageMiddleware } from "./usage";
import { createWorkersAi } from "./workers-ai";

// --- Key lists ---------------------------------------------------------------
// A list is for replacing a key without downtime: a refused one is skipped. It
// is not a way to get more capacity. Groq's limits are per account, and its
// acceptable use policy forbids getting past them with several accounts.
//
// Each provider reads a comma-separated list, falling back to the original
// single-key name so existing .env files keep working:
//   GROQ_API_KEYS=new_key,old_key         (or GROQ_API_KEY=key)
//   CLOUDFLARE_API_TOKEN=token            (with CLOUDFLARE_ACCOUNT_ID=...)
export type ProviderName = "groq" | "workersai";

const KEY_ENV: Record<ProviderName, [plural: string, singular: string]> = {
  groq: ["GROQ_API_KEYS", "GROQ_API_KEY"],
  workersai: ["CLOUDFLARE_API_TOKENS", "CLOUDFLARE_API_TOKEN"],
};

/**
 * A caller's OWN provider keys, if they brought any (SCALE-PLAN Phase D.1).
 *
 * Structurally identical to lib/keys/store.ts's UserKeyring, declared here so
 * this package does not depend on the app, and stays usable from scripts that
 * have no user at all.
 */
export type CallerKeys = Partial<Record<ProviderName, string>>;

// The shared, app-owned pool: a comma-separated env var per provider, falling
// back to the original single-key name.
function sharedKeys(provider: ProviderName): string[] {
  // A Workers AI token is useless without the account it belongs to, which is
  // part of the URL. One account only: its free allowance is per account.
  if (provider === "workersai" && !process.env.CLOUDFLARE_ACCOUNT_ID?.trim()) return [];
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
 * A caller with a Groq key still uses the shared pool for Workers AI steps.
 * Per provider, not all-or-nothing — anything else would mean bringing one key
 * silently disabled the providers they did not bring one for.
 */
export function keysFor(provider: ProviderName, caller?: CallerKeys): string[] {
  const own = caller?.[provider]?.trim();
  if (own) return [own];
  return sharedKeys(provider);
}

// Provider clients are keyed by API key so each key gets its own client, built
// once and reused across requests.
const clientCache = new Map<string, (model: string) => LanguageModel>();

// Whether this key is the caller's own rather than one from the shared pool.
// Recorded on every call so token use can be charged to the right budget.
export function isOwnKey(provider: ProviderName, apiKey: string, caller?: CallerKeys): boolean {
  return caller?.[provider]?.trim() === apiKey;
}

function rawClientFor(provider: ProviderName, apiKey: string): (model: string) => LanguageModel {
  const cacheKey = `${provider}:${apiKey}`;
  let client = clientCache.get(cacheKey);
  if (!client) {
    if (provider === "groq") {
      client = createGroq({ apiKey });
    } else if (provider === "workersai") {
      // See workers-ai.ts for the two request fixes it needs.
      client = createWorkersAi(apiKey);
    } else {
      throw new Error(`Unknown provider: ${provider satisfies never}`);
    }
    clientCache.set(cacheKey, client);
  }
  return client;
}

// Every model the app uses is built here, and every one is wrapped so its token
// use is recorded (usage.ts). Nothing reaches a provider unmetered.
export function clientFor(provider: ProviderName, apiKey: string, ownKey = false): (model: string) => LanguageModel {
  const base = rawClientFor(provider, apiKey);
  return (model: string) =>
    wrapLanguageModel({
      model: base(model) as ProviderModel,
      middleware: usageMiddleware({ provider, model, ownKey }),
    });
}

// Rotating start offset per provider, so consecutive requests don't all hammer
// key #1 and leave the rest idle. Advanced once per call, not per retry.
const rotation: Record<ProviderName, number> = { groq: 0, workersai: 0 };

export function nextStart(provider: ProviderName, keyCount: number): number {
  const i = rotation[provider] % keyCount;
  rotation[provider] = (rotation[provider] + 1) % keyCount;
  return i;
}

// Names a key without printing it, or anything derived from it. A shared key is
// named by its place in the env list ("groq:2" is the second), so the log says
// which one to fix. Anyone else's key gets a number for the life of the process.
const otherKeys = new Map<string, number>();

export function keyName(provider: ProviderName, key: string): string {
  const place = sharedKeys(provider).indexOf(key);
  if (place >= 0) return `${provider}:${place + 1}`;
  let n = otherKeys.get(key);
  if (!n) otherKeys.set(key, (n = otherKeys.size + 1));
  return `${provider}:own-${n}`;
}
