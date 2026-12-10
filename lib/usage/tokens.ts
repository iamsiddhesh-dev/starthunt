// Daily token budgets: per user, and a soft cap for the whole site (Phase 1a).
//
// The request quotas in quota.ts count turns and searches, but what runs out
// first is tokens: Groq gives each model 200,000 a day, and one search can cost
// more than ten "hi"s. So every model call is metered (lib/llm/usage.ts), and
// what a request spent on the SHARED keys is added to the user's day here.
//
// What counts: input not served from Groq's prompt cache, plus output. Groq
// documents that cached tokens do not count towards its rate limits, so
// counting them here would refuse users for tokens the provider never charged.
// Calls on a user's own key count zero: their key, their limits.
//
// The order is check, then run, then charge. A turn is never refused halfway,
// so a user can end a day slightly over their budget; the next turn is then
// refused. That is the price of not knowing a turn's cost before it runs.
//
// Stored in usage_counters under its own action name, so no schema change.

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { usageCounters } from "@/db/schema";
import type { CallerKeys } from "@/lib/llm";
import type { LlmCallUsage } from "@/lib/llm/usage";

export const TOKEN_ACTION = "llm_tokens";

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    console.error(`[tokens] ${name}=${raw} is not a non-negative integer; using ${fallback}.`);
    return fallback;
  }
  return n;
}

// Defaults (2026-12-10). A new user's first visit (hello, resume, one search)
// measured 25,547 tokens, and a search turn alone 14,190 (docs/NUMBERS.md).
// Anonymous gets that first visit plus about one more search; signed-in gets
// about ten searches. The site cap
// is about two thirds of the shared daily capacity: two Groq models at 200k
// each plus Workers AI's ~230k.
export function tokenLimit(isAnonymous: boolean): number {
  return isAnonymous ? envInt("QUOTA_ANON_TOKENS", 40_000) : envInt("QUOTA_TOKENS", 150_000);
}

export function siteSoftCap(): number {
  return envInt("SITE_TOKEN_SOFT_CAP", 400_000);
}

/** Tokens a call took from the shared allowance. */
export function billableTokens(u: LlmCallUsage): number {
  if (u.ownKey) return 0;
  return Math.max(0, u.input - u.cached) + u.output;
}

/** A sink for withUsageSink that adds up what a request spent. */
export function tokenMeter() {
  let total = 0;
  return {
    sink: (u: LlmCallUsage) => {
      total += billableTokens(u);
    },
    get total() {
      return total;
    },
  };
}

/** A user who brought a Groq key spends their own allowance, not ours. */
export function tokenExempt(caller: CallerKeys | undefined): boolean {
  return Boolean(caller?.groq?.trim());
}

export interface TokenVerdict {
  allowed: boolean;
  used: number;
  limit: number;
  exempt: boolean;
}

export async function tokenBudget(
  userId: string,
  opts: { isAnonymous: boolean; caller?: CallerKeys },
): Promise<TokenVerdict> {
  const limit = tokenLimit(opts.isAnonymous);
  if (tokenExempt(opts.caller)) return { allowed: true, used: 0, limit, exempt: true };
  const [row] = await db
    .select({ count: usageCounters.count })
    .from(usageCounters)
    .where(
      and(
        eq(usageCounters.userId, userId),
        eq(usageCounters.action, TOKEN_ACTION),
        sql`${usageCounters.day} = current_date`,
      ),
    )
    .limit(1);
  const used = row?.count ?? 0;
  return { allowed: used < limit, used, limit, exempt: false };
}

/** Add what a request spent. Never throws: it runs after the work is done. */
export async function chargeTokens(userId: string, tokens: number): Promise<void> {
  if (tokens <= 0) return;
  try {
    await db.execute(sql`
      INSERT INTO usage_counters (user_id, day, action, count)
      VALUES (${userId}::uuid, current_date, ${TOKEN_ACTION}, ${Math.round(tokens)})
      ON CONFLICT (user_id, day, action) DO UPDATE
        SET count = usage_counters.count + ${Math.round(tokens)}
    `);
  } catch (err) {
    console.error(`[tokens] could not charge ${tokens} tokens to ${userId}:`, err);
  }
}

export async function siteTokensToday(): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${usageCounters.count}), 0)::int` })
    .from(usageCounters)
    .where(and(eq(usageCounters.action, TOKEN_ACTION), sql`${usageCounters.day} = current_date`));
  return Number(row?.total ?? 0);
}

/**
 * Past the site's soft cap, anonymous visitors stop starting searches, so what
 * is left of the day goes to people who signed in. Their own key always works.
 */
export async function siteBusyBlocks(opts: { isAnonymous: boolean; caller?: CallerKeys }): Promise<boolean> {
  if (!opts.isAnonymous || tokenExempt(opts.caller)) return false;
  return (await siteTokensToday()) >= siteSoftCap();
}

// Same voice and rules as quotaMessage in quota.ts: honest, no scolding, and
// "free" said out loud wherever an own key comes up.
export function tokenBudgetMessage(isAnonymous: boolean): string {
  return isAnonymous
    ? "that's all the free model time i can give one visitor today, sorry — it resets at midnight utc. sign in and you get a lot more, or drop in your own groq key (100% free, 60 seconds, no card, ever) and i'll stop counting."
    : "you've used today's share of my free model time — it resets at midnight utc. add your own free groq key in the account menu (60 seconds, no card) and i'll stop counting.";
}

export function siteBusyMessage(): string {
  return "the site's free model time is nearly used up for today, so searches are on hold for visitors who aren't signed in. sign in and i can still search for you, or add your own free groq key (60 seconds, no card).";
}
