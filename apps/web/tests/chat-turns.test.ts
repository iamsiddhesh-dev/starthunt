// A turn is saved while it happens, so nothing a visitor was shown is lost when
// the function dies, the tab closes or the model stops half way.

import type { ChatEvent } from "@starthunt/core";
import { asc, eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chatTurns, conversations, messages, usageCounters, users } from "@/db/schema";
import { GET } from "@/app/api/conversations/[id]/route";
import { POST } from "@/app/api/chat/route";
import { POST as STOP } from "@/app/api/chat/stop/route";
import { runChatTurn, type ChatTurnInput } from "@/lib/chat/agent";
import { claimLostTurns, CUT_AFTER_CARDS } from "@/lib/chat/turns";
import { db } from "@/lib/db";
import { consume } from "@/lib/usage/quota";
import { getOrCreateUser } from "@/lib/user";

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
vi.mock("@/lib/keys/store", () => ({ keyringFor: vi.fn(async () => ({})), touchKeys: vi.fn() }));

const agent = (play: (turn: ChatTurnInput) => Promise<string>) =>
  vi.mocked(runChatTurn).mockImplementation(async (turn) => ({ text: await play(turn), jobs: [] }));

const card = { title: "Engineer", company: "Acme" } as never;
// The default second is not enough while a build runs beside the tests.
const SLOW_CI = { timeout: 10_000 };

const thread = (conversationId: string) =>
  db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.ordinal));
const turnsOf = (conversationId: string) =>
  db.select().from(chatTurns).where(eq(chatTurns.conversationId, conversationId));
const used = async (userId: string) =>
  Object.fromEntries(
    (await db.select().from(usageCounters).where(eq(usageCounters.userId, userId))).map((r) => [r.action, r.count]),
  );

/** Send a turn and read its events, calling `seen` as each one arrives. */
async function send(body: object, seen?: (event: ChatEvent) => Promise<void> | void) {
  const res = await POST(new Request("http://test/api/chat", { method: "POST", body: JSON.stringify(body) }));
  const events: ChatEvent[] = [];
  if (!res.body) return { status: res.status, events };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line) as ChatEvent;
      events.push(event);
      await seen?.(event);
    }
  }
  return { status: res.status, events };
}

const idOf = (events: ChatEvent[]) => {
  const first = events.find((e) => e.type === "conversation");
  if (first?.type !== "conversation") throw new Error("no conversation event");
  return first.conversationId;
};

const load = async (id: string) => {
  const res = await GET(new Request("http://test"), { params: Promise.resolve({ id }) });
  return { status: res.status, body: (await res.json()) as { messages?: unknown[]; running?: unknown } };
};

/** A turn that died `seconds` ago, on a new thread of theirs. */
async function deadTurn(userId: string, row: Partial<typeof chatTurns.$inferInsert>, seconds = 100) {
  const [conversation] = await db.insert(conversations).values({ userId }).returning({ id: conversations.id });
  await db.insert(messages).values({ conversationId: conversation.id, role: "user", content: "hi" });
  await db.insert(usageCounters).values({ userId, day: sql`current_date`, action: "chat_turn", count: 3 });
  const [{ day }] = (await db.execute(sql`select current_date::text as day`)) as unknown as { day: string }[];
  await db.insert(chatTurns).values({
    conversationId: conversation.id,
    startedAt: new Date(Date.now() - seconds * 1000),
    charges: [{ action: "chat_turn", day }],
    ...row,
  });
  return conversation.id;
}

let userId: string;
beforeAll(async () => {
  await db.execute(sql`select 1`);
});
beforeEach(async () => {
  vi.mocked(runChatTurn).mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const [user] = await db.insert(users).values({ isAnonymous: false }).returning({ id: users.id });
  userId = user.id;
  vi.mocked(getOrCreateUser).mockResolvedValue(userId);
});

describe("while a turn runs", () => {
  it("has a card stored before the browser gets it", async () => {
    let finish = () => {};
    const hold = new Promise<void>((resolve) => (finish = resolve));
    agent(async ({ emit }) => {
      await emit({ type: "jobs", jobs: [card] });
      await hold;
      return "one there.";
    });
    let storedAtSight: string[] = [];
    let shownAtSight = false;
    let conversationId = "";
    await send({ message: "search" }, async (e) => {
      if (e.type === "conversation") conversationId = e.conversationId;
      if (e.type === "jobs") {
        storedAtSight = (await thread(conversationId)).map((m) => m.kind);
        shownAtSight = (await turnsOf(conversationId))[0].shown;
        finish();
      }
    });
    expect(storedAtSight).toEqual(["text", "jobs"]);
    expect(shownAtSight).toBe(true);
    expect((await thread(conversationId)).map((m) => m.kind)).toEqual(["text", "jobs", "text"]);
    expect(await turnsOf(conversationId)).toEqual([]);
  });

  it("can be seen by a reload, with the words and the step so far", async () => {
    let finish = () => {};
    const hold = new Promise<void>((resolve) => (finish = resolve));
    agent(async ({ emit }) => {
      await emit({ type: "step", message: "read 8 of 24 jobs" });
      await emit({ type: "text-delta", delta: "so far" });
      await hold;
      return "so far so good.";
    });
    let conversationId = "";
    let during: Awaited<ReturnType<typeof load>> | undefined;
    await send({ message: "hi" }, async (e) => {
      if (e.type === "conversation") conversationId = e.conversationId;
      if (e.type === "text-delta") {
        await vi.waitFor(async () => expect((await turnsOf(conversationId))[0].text).toBe("so far"), SLOW_CI);
        during = await load(conversationId);
        finish();
      }
    });
    expect(during?.body.running).toEqual({ text: "so far", step: "read 8 of 24 jobs" });
    expect((await load(conversationId)).body.running).toBeNull();
  });

  it("is finished and stored even when the tab has closed", async () => {
    let finish = () => {};
    const hold = new Promise<void>((resolve) => (finish = resolve));
    agent(async ({ emit }) => {
      await hold;
      await emit({ type: "text-delta", delta: "still" });
      return "still here.";
    });
    const res = await POST(new Request("http://test/api/chat", { method: "POST", body: JSON.stringify({ message: "hi" }) }));
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    const conversationId = idOf([JSON.parse(first.split("\n")[0])]);
    await reader.cancel();
    finish();
    await vi.waitFor(async () => expect(await turnsOf(conversationId)).toEqual([]), SLOW_CI);
    expect((await thread(conversationId)).map((m) => m.content)).toEqual(["hi", "still here."]);
    expect(await used(userId)).toEqual({ chat_turn: 1 });
  });
});

describe("a reply that breaks half way", () => {
  it("keeps the words shown, marked as cut off", async () => {
    agent(async ({ emit }) => {
      await emit({ type: "text-delta", delta: "half a" });
      throw new Error("the model's stream failed: terminated");
    });
    const { events } = await send({ message: "hi" });
    expect(events.at(-1)).toEqual({ type: "text", message: "half a", cut: true });
    const stored = await thread(idOf(events));
    expect(stored.at(-1)).toMatchObject({ content: "half a", display: { cut: true } });
  });
});

describe("a reply they stop", () => {
  const stop = async (conversationId: unknown) => {
    const res = await STOP(new Request("http://test", { method: "POST", body: JSON.stringify({ conversationId }) }));
    return { status: res.status, body: (await res.json()) as { stopping?: boolean } };
  };
  // Runs until the turn is ended for it, as a model call does.
  const untilStopped = (signal: AbortSignal | undefined) =>
    new Promise<string>((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));

  it("keeps the words written, marked as stopped, and still counts", async () => {
    agent(async ({ emit, signal }) => {
      await emit({ type: "text-delta", delta: "half a" });
      return untilStopped(signal);
    });
    let id = "";
    const { events } = await send({ message: "hi" }, async (event) => {
      if (event.type === "conversation") id = event.conversationId;
      if (event.type === "text-delta") expect((await stop(id)).body).toEqual({ stopping: true });
    });
    expect(events.at(-1)).toEqual({ type: "text", message: "half a", stopped: true });
    expect((await thread(id)).at(-1)).toMatchObject({ content: "half a", display: { stopped: true } });
    expect(await turnsOf(id)).toEqual([]);
    expect((await load(id)).body.messages?.at(-1)).toMatchObject({ text: "half a", stopped: true });
    expect((await used(userId)).chat_turn).toBe(1);
  });

  it("says so when nothing was written, and keeps the search it had started counted", async () => {
    agent(async ({ emit, signal, onSearchCharge }) => {
      const charge = await consume(userId, "search", { isAnonymous: false });
      onSearchCharge?.(charge);
      await emit({ type: "step", message: "Reading the 24 closest jobs" });
      return untilStopped(signal);
    });
    let id = "";
    const { events } = await send({ message: "find me jobs" }, async (event) => {
      if (event.type === "conversation") id = event.conversationId;
      if (event.type === "step") await stop(id);
    });
    expect(events.at(-1)).toEqual({ type: "text", message: "Stopped." });
    expect(await used(userId)).toMatchObject({ chat_turn: 1, search: 1 });
  });

  it("answers 404 for a thread that is not theirs, and false when nothing runs", async () => {
    agent(async () => "hello");
    const id = idOf((await send({ message: "hi" })).events);
    expect(await stop(id)).toEqual({ status: 200, body: { stopping: false } });
    expect((await stop("nonsense")).status).toBe(404);
    expect((await stop(undefined)).status).toBe(400);
    const [stranger] = await db.insert(users).values({}).returning();
    vi.mocked(getOrCreateUser).mockResolvedValue(stranger.id);
    expect((await stop(id)).status).toBe(404);
  });
});

describe("what is not a message", () => {
  it("answers 400 to a body that is not JSON", async () => {
    const post = (body: string) => POST(new Request("http://test/api/chat", { method: "POST", body }));
    expect((await post("{")).status).toBe(400);
    expect((await post("null")).status).toBe(400);
  });

  it("turns away one too long to read, without counting it", async () => {
    const { events } = await send({ message: "a".repeat(12_001) });
    expect(events).toEqual([{ type: "error", message: expect.stringContaining("12,000") }]);
    expect(await used(userId)).toEqual({});
  });
});

describe("answering again", () => {
  it("stores no second copy of their message and tells the model why", async () => {
    agent(async ({ emit }) => {
      await emit({ type: "text-delta", delta: "half a" });
      throw new Error("terminated");
    });
    const conversationId = idOf((await send({ message: "what now?" })).events);

    let history: ChatTurnInput["history"] = [];
    agent(async (turn) => {
      history = turn.history;
      return "a whole answer.";
    });
    await send({ conversationId, retry: true });
    expect((await thread(conversationId)).map((m) => m.content)).toEqual(["what now?", "half a", "a whole answer."]);
    expect(history.map((m) => m.role)).toEqual(["user"]);
    expect(history[0].content).toBe("what now?");
  });

  it("asks the model to answer again when cards stayed on screen", async () => {
    agent(async ({ emit }) => {
      await emit({ type: "jobs", jobs: [card] });
      await emit({ type: "text-delta", delta: "two of" });
      throw new Error("terminated");
    });
    const conversationId = idOf((await send({ message: "search" })).events);
    let history: ChatTurnInput["history"] = [];
    agent(async (turn) => {
      history = turn.history;
      return "sure.";
    });
    await send({ conversationId, retry: true });
    expect(history.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(history[2].content).toContain("cut off");
  });

  it("needs a thread with a message of theirs", async () => {
    expect((await send({ retry: true })).status).toBe(400);
  });
});

describe("a turn whose function died", () => {
  it("is settled once, and costs nothing when nothing was shown", async () => {
    const conversationId = await deadTurn(userId, {});
    await Promise.all([claimLostTurns(userId, conversationId), claimLostTurns(userId, conversationId)]);
    expect(await used(userId)).toEqual({ chat_turn: 2 });
    expect((await thread(conversationId)).map((m) => m.role)).toEqual(["user"]);
    expect(await turnsOf(conversationId)).toEqual([]);
  });

  it("keeps the words that were shown", async () => {
    const conversationId = await deadTurn(userId, { text: "you should" });
    await claimLostTurns(userId, conversationId);
    await claimLostTurns(userId, conversationId);
    expect((await thread(conversationId)).map((m) => m.content)).toEqual(["hi", "you should"]);
    expect(await used(userId)).toEqual({ chat_turn: 3 });
  });

  it("says so under cards that were left with no reply", async () => {
    const conversationId = await deadTurn(userId, { shown: true });
    const { body } = await load(conversationId);
    expect(body.messages?.at(-1)).toMatchObject({ text: CUT_AFTER_CARDS, cut: true });
    expect(body.running).toBeNull();
  });

  it("is left alone while it can still be running", async () => {
    const conversationId = await deadTurn(userId, { text: "working" }, 30);
    const { body } = await load(conversationId);
    expect(body.running).toEqual({ text: "working", step: null });
    expect(body.messages).toHaveLength(1);
  });

  it("is not shown to or settled by anyone else", async () => {
    const [other] = await db.insert(users).values({}).returning({ id: users.id });
    const conversationId = await deadTurn(other.id, { text: "private" });
    expect((await load(conversationId)).status).toBe(404);
    expect((await send({ conversationId, message: "hi" })).status).toBe(404);
    expect((await send({ conversationId, retry: true })).status).toBe(404);
    expect(await turnsOf(conversationId)).toHaveLength(1);
  });
});
