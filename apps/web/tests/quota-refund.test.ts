// A turn is charged before the model runs, so a provider failure has to hand the
// charge back.

import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usageCounters, users } from "@/db/schema";
import { POST } from "@/app/api/chat/route";
import { runChatTurn } from "@/lib/chat/agent";
import { loadOwnedConversation } from "@/lib/chat/conversations";
import { db } from "@/lib/db";
import { getOrCreateUser } from "@/lib/user";
import { consume, refund } from "@/lib/usage/quota";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  const testDb = await createTestDb();
  // postgres-js resolves execute() to the rows; PGlite wraps them in { rows }.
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

const outage = () => Object.assign(new Error("503 service unavailable"), { statusCode: 503 });

const used = async (userId: string) => {
  const rows = await db.select().from(usageCounters).where(eq(usageCounters.userId, userId));
  return Object.fromEntries(rows.map((r) => [r.action, r.count]));
};

async function send(body: object = { message: "hi" }) {
  const res = await POST(new Request("http://test/api/chat", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, text: await res.text() };
}

let userId: string;
beforeEach(async () => {
  vi.mocked(runChatTurn).mockReset();
  const [user] = await db.insert(users).values({ isAnonymous: false }).returning({ id: users.id });
  userId = user.id;
  vi.mocked(getOrCreateUser).mockResolvedValue(userId);
});

describe("chat turn quota", () => {
  it("keeps the charge when the turn succeeds", async () => {
    vi.mocked(runChatTurn).mockResolvedValue({ text: "hello", jobs: [] });
    await send();
    expect(await used(userId)).toEqual({ chat_turn: 1 });
  });

  it("refunds it when the provider fails", async () => {
    vi.mocked(runChatTurn).mockRejectedValue(outage());
    const { text } = await send();
    expect(text).toContain('"type":"error"');
    expect(await used(userId)).toEqual({ chat_turn: 0 });
  });

  it("refunds the search too when it never produced cards", async () => {
    vi.mocked(runChatTurn).mockImplementation(async ({ onSearchCharge }) => {
      onSearchCharge?.(await consume(userId, "search", { isAnonymous: false }));
      throw outage();
    });
    await send();
    expect(await used(userId)).toEqual({ chat_turn: 0, search: 0 });
  });

  it("keeps both charges when job cards were delivered before the failure", async () => {
    vi.mocked(runChatTurn).mockImplementation(async ({ emit, onSearchCharge }) => {
      onSearchCharge?.(await consume(userId, "search", { isAnonymous: false }));
      emit({ type: "jobs", jobs: [{ title: "Engineer", company: "Acme" } as never] });
      throw outage();
    });
    const { text } = await send();
    expect(await used(userId)).toEqual({ chat_turn: 1, search: 1 });
    // The reply after the search is what usually fails, and it must not turn a
    // successful search into an error on screen.
    expect(text).not.toContain('"type":"error"');
    expect(text).toContain("Engineer at Acme");
  });

  it("charges nothing for a thread that is not theirs", async () => {
    vi.mocked(loadOwnedConversation).mockResolvedValue(null as never);
    const { status } = await send({ message: "hi", conversationId: "55555555-5555-4555-8555-555555555555" });
    expect(status).toBe(404);
    expect(await used(userId)).toEqual({});
  });
});

describe("refund", () => {
  it("hands one charge back once, however often it is called", async () => {
    await consume(userId, "search", { isAnonymous: false });
    const charge = await consume(userId, "search", { isAnonymous: false });
    await refund(userId, "search", charge);
    await refund(userId, "search", charge);
    expect(await used(userId)).toEqual({ search: 1 });
  });

  it("never takes a counter below zero", async () => {
    const charge = await consume(userId, "search", { isAnonymous: false });
    await db.execute(sql`UPDATE usage_counters SET count = 0 WHERE user_id = ${userId}::uuid`);
    await refund(userId, "search", charge);
    expect(await used(userId)).toEqual({ search: 0 });
  });
});
