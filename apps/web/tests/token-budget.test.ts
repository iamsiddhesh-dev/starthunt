// Phase 1a: daily token budgets. Tokens, not requests, are what run out, so
// each user's shared-key spend is counted and capped, and past a site-wide
// soft cap anonymous visitors stop starting searches.

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usageCounters, users } from "@/db/schema";
import { POST } from "@/app/api/chat/route";
import { runChatTurn } from "@/lib/chat/agent";
import { db } from "@/lib/db";
import { recordUsage, type LlmCallUsage } from "@/lib/llm/usage";
import { getOrCreateUser } from "@/lib/user";
import {
  billableTokens,
  chargeTokens,
  siteBusyBlocks,
  tokenBudget,
  tokenBudgetMessage,
} from "@/lib/usage/tokens";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  const testDb = await createTestDb();
  const execute = testDb.execute.bind(testDb);
  testDb.execute = (async (query: Parameters<typeof execute>[0]) =>
    (await execute(query)).rows) as unknown as typeof testDb.execute;
  return { db: testDb };
});
vi.mock("@/lib/user", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user")>()),
  getOrCreateUser: vi.fn(),
}));
vi.mock("@/lib/chat/agent", () => ({ runChatTurn: vi.fn() }));
vi.mock("@/lib/chat/conversations", () => ({
  appendMessages: vi.fn(),
  createConversation: vi.fn(async () => "44444444-4444-4444-8444-444444444444"),
  ensureTitle: vi.fn(),
  loadOwnedConversation: vi.fn(),
  loadTurnContext: vi.fn(async () => []),
  recentMemeIds: vi.fn(async () => []),
  reviveConversation: vi.fn(),
  storeSummary: vi.fn(),
}));
vi.mock("@/lib/chat/turns", () => ({
  claimLostTurns: vi.fn(),
  finishTurn: vi.fn(),
  keepShown: vi.fn(),
  runningTurn: vi.fn(async () => null),
  saveTurn: vi.fn(),
  startTurn: vi.fn(async () => "55555555-5555-4555-8555-555555555555"),
  watchForStop: vi.fn(async () => {}),
}));
vi.mock("@/lib/keys/store", () => ({ keyringFor: vi.fn(async () => ({})), touchKeys: vi.fn() }));

const call = (over: Partial<LlmCallUsage>): LlmCallUsage => ({
  task: "chat",
  provider: "groq",
  model: "openai/gpt-oss-120b",
  input: 1000,
  cached: 0,
  output: 100,
  reasoning: 0,
  ownKey: false,
  ...over,
});

const counters = async (userId: string) => {
  const rows = await db.select().from(usageCounters).where(eq(usageCounters.userId, userId));
  return Object.fromEntries(rows.map((r) => [r.action, r.count]));
};

let userId: string;
beforeEach(async () => {
  vi.unstubAllEnvs();
  vi.mocked(runChatTurn).mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  const [user] = await db.insert(users).values({ isAnonymous: true }).returning({ id: users.id });
  userId = user.id;
  vi.mocked(getOrCreateUser).mockResolvedValue(userId);
});

describe("what counts", () => {
  it("counts uncached input plus output, and nothing on the caller's own key", () => {
    expect(billableTokens(call({ input: 3000, cached: 2500, output: 200 }))).toBe(700);
    expect(billableTokens(call({ ownKey: true }))).toBe(0);
  });
});

describe("per-user budget", () => {
  it("adds up charges and refuses once the day's budget is spent", async () => {
    vi.stubEnv("QUOTA_ANON_TOKENS", "5000");
    await chargeTokens(userId, 3000);
    expect((await tokenBudget(userId, { isAnonymous: true })).allowed).toBe(true);
    await chargeTokens(userId, 2500);
    const verdict = await tokenBudget(userId, { isAnonymous: true });
    expect(verdict).toMatchObject({ allowed: false, used: 5500, limit: 5000 });
  });

  it("never refuses someone on their own groq key", async () => {
    vi.stubEnv("QUOTA_ANON_TOKENS", "0");
    expect((await tokenBudget(userId, { isAnonymous: true, caller: { groq: "gsk_x" } })).allowed).toBe(true);
  });
});

describe("site soft cap", () => {
  it("blocks anonymous searches only, and only past the cap", async () => {
    vi.stubEnv("SITE_TOKEN_SOFT_CAP", "10000");
    expect(await siteBusyBlocks({ isAnonymous: true })).toBe(false);
    await chargeTokens(userId, 12000);
    expect(await siteBusyBlocks({ isAnonymous: true })).toBe(true);
    expect(await siteBusyBlocks({ isAnonymous: false })).toBe(false);
    expect(await siteBusyBlocks({ isAnonymous: true, caller: { groq: "gsk_x" } })).toBe(false);
  });
});

describe("chat route", () => {
  const send = async () => {
    const res = await POST(new Request("http://test/api/chat", { method: "POST", body: JSON.stringify({ message: "hi" }) }));
    return res.text();
  };

  it("charges what the turn spent on shared keys", async () => {
    vi.mocked(runChatTurn).mockImplementation(async () => {
      recordUsage(call({ input: 3000, cached: 2000, output: 300 }));
      recordUsage(call({ input: 500, output: 50, ownKey: true }));
      return { text: "hello", jobs: [] };
    });
    await send();
    await new Promise((r) => setTimeout(r, 50));
    expect((await counters(userId)).llm_tokens).toBe(1300);
  });

  it("refuses a turn over budget and hands the turn back", async () => {
    vi.stubEnv("QUOTA_ANON_TOKENS", "1000");
    await chargeTokens(userId, 1000);
    const text = await send();
    expect(text).toContain(JSON.stringify(tokenBudgetMessage(true)).slice(1, 40));
    expect(runChatTurn).not.toHaveBeenCalled();
    expect((await counters(userId)).chat_turn).toBe(0);
  });
});
