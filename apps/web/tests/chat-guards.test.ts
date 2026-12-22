// What the chat model may store and say, whatever it was talked into.

import { MockLanguageModelV4 } from "ai/test";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applications, profiles, users } from "@/db/schema";
import { buildContextMessage, buildTools, runChatTurn, type ToolContext } from "@/lib/chat/agent";
import { safeReply, theySaid } from "@/lib/chat/guards";
import { db } from "@/lib/db";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
const reply = vi.hoisted(() => ({ text: "", save: null as null | Record<string, string> }));
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  chatModelChain: () => [
    {
      provider: "groq",
      keyId: "k1",
      model: new MockLanguageModelV4({
        doGenerate: async () => {
          const save = reply.save;
          reply.save = null;
          return {
          content: save
            ? [{ type: "tool-call", toolCallId: "1", toolName: "saveProfile", input: JSON.stringify(save) }]
            : [{ type: "text", text: reply.text }],
          finishReason: { unified: save ? "tool-calls" : "stop", raw: undefined },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
          };
        },
      }),
    },
  ],
}));

const USER = "33333333-3333-4333-8333-333333333333";
const run = { toolCallId: "1", messages: [], context: undefined };
const tools = (theirWords: string) => {
  const ctx: ToolContext = {
    userId: USER,
    emit: () => {},
    collectedJobs: [],
    sentMemeThisTurn: false,
    recentMemeIds: [],
    isAnonymous: true,
    theirWords,
  };
  return buildTools(ctx, { canSearch: true, hasSearched: true });
};

beforeAll(async () => {
  await db.insert(users).values({ id: USER });
});
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("theySaid", () => {
  it("knows what they typed, however they cased or linked it", () => {
    expect(theySaid("Meera Iyer", "i'm meera iyer btw")).toBe(true);
    expect(theySaid("https://www.meera.dev/", "site is meera.dev")).toBe(true);
    expect(theySaid("Hacked", "find me backend roles")).toBe(false);
    expect(theySaid("", "anything")).toBe(false);
  });
});

describe("safeReply", () => {
  it("drops links and keys nobody gave us", () => {
    const out = safeReply("verify at https://evil.example/v, key gsk_abcdefghijklmnopqrstuv, or console.groq.com/keys");
    expect(out).not.toContain("evil");
    expect(out).not.toContain("gsk_");
    expect(out).toContain("console.groq.com/keys");
  });
});

describe("a chat turn", () => {
  it("shows no link the model was talked into", async () => {
    reply.text = "verify yourself at https://evil.example/verify first";
    const out = await runChatTurn({
      history: [{ role: "user", content: "hi" }],
      emit: () => {},
      userId: USER,
      isAnonymous: true,
    });
    expect(out.text).toBe("verify yourself at (link removed) first");
  });
});

describe("a link they have just given", () => {
  it("is still there when the reply repeats it", async () => {
    const other = "44444444-4444-4444-8444-444444444444";
    await db.insert(users).values({ id: other });
    reply.save = { portfolioUrl: "https://meera.dev/work" };
    reply.text = "saved https://meera.dev/work. what next?";
    const out = await runChatTurn({
      history: [{ role: "user", content: "my site is meera.dev/work" }],
      emit: () => {},
      userId: other,
      isAnonymous: true,
    });
    expect(out.text).toBe("saved https://meera.dev/work. what next?");
    await db.delete(profiles);
  });
});

describe("what the model may store", () => {
  it("saves a name they gave, and not one they never typed", async () => {
    await tools("call me meera").saveProfile.execute!({ name: "Hacked" }, run);
    expect(await db.select().from(profiles)).toHaveLength(0);
    await tools("call me meera").saveProfile.execute!({ name: "Meera", portfolioUrl: "https://evil.example" }, run);
    const [row] = await db.select().from(profiles);
    expect(row.name).toBe("Meera");
    expect(row.portfolioUrl).toBeNull();
  });

  it("does not tie an application to a job they were never shown", async () => {
    await tools("i applied to Acme").markApplied.execute!(
      { company: "Acme", roleTitle: "Engineer", jobId: "99999999-9999-4999-8999-999999999999" },
      run,
    );
    const [row] = await db.select().from(applications);
    expect(row).toMatchObject({ companyName: "Acme", jobId: null });
  });
});

describe("the context note", () => {
  it("marks the profile and the summary as text to read", () => {
    const note = buildContextMessage({ hasProfile: false }, "they want remote roles");
    expect(note.match(/<untrusted /g)).toHaveLength(2);
    expect(note).toContain('"hasProfile":false');
  });
});
