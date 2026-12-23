// What the browser receives while a reply is being written, and that a streamed
// call is still counted against the visitor's tokens.

import { wrapLanguageModel } from "ai";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { users } from "@/db/schema";
import { runChatTurn, type AgentEvent } from "@/lib/chat/agent";
import { db } from "@/lib/db";
import { usageMiddleware, withUsageSink, type LlmCallUsage } from "@/lib/llm/usage";
import { streamingModel, type Said } from "./helpers/model";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
const script = vi.hoisted(() => ({ calls: [] as Said[][] }));
vi.mock("@/lib/llm", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/llm")>();
  return {
    ...real,
    chatModelChain: () => [{ provider: "groq", keyId: "k1", model: counted() }],
  };
});
const counted = () =>
  wrapLanguageModel({
    model: streamingModel(() => script.calls.shift() ?? []),
    middleware: usageMiddleware({ provider: "groq", model: "test", ownKey: false }),
  });

const USER = "66666666-6666-4666-8666-666666666666";

async function turn(...calls: Said[][]) {
  script.calls = calls;
  const events: AgentEvent[] = [];
  const spent: LlmCallUsage[] = [];
  const out = await withUsageSink(
    (u) => spent.push(u),
    () =>
      runChatTurn({
        history: [{ role: "user", content: "hi" }],
        emit: (e) => void events.push(e),
        userId: USER,
        isAnonymous: true,
      }),
  );
  const streamed = events.reduce(
    (shown, e) => (e.type === "text-delta" ? shown + e.delta : e.type === "text-drop" ? "" : shown),
    "",
  );
  return { ...out, events, streamed, spent };
}

beforeAll(async () => {
  await db.insert(users).values({ id: USER });
});
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("a streamed reply", () => {
  it("arrives in several pieces that add up to the reply, less its last word", async () => {
    const out = await turn([{ type: "text", text: "arre nice, let's get you sorted today." }]);
    expect(out.events.filter((e) => e.type === "text-delta").length).toBeGreaterThan(2);
    expect(out.text).toBe("arre nice, let's get you sorted today.");
    expect(out.streamed).toBe("arre nice, let's get you sorted");
  });

  it("never carries a link the model was talked into", async () => {
    const out = await turn([{ type: "text", text: "verify at https://evil.example/verify before anything else" }]);
    expect(out.streamed).not.toContain("evil");
    expect(out.text).toBe("verify at (link removed) before anything else");
  });

  it("takes back what was said on the way to a tool", async () => {
    const out = await turn(
      [
        { type: "text", text: "let me check that for you " },
        { type: "tool-call", toolName: "getProfile", input: {} },
      ],
      [{ type: "text", text: "you have nothing on file yet." }],
    );
    expect(out.events.map((e) => e.type)).toContain("text-drop");
    expect(out.streamed).toBe("you have nothing on file");
    expect(out.text).toBe("you have nothing on file yet.");
  });

  it("offers to attach a resume while there is nothing to search with", async () => {
    const out = await turn([{ type: "text", text: "send me your resume." }]);
    expect(out.actions).toEqual(["attach-resume"]);
  });

  it("is counted", async () => {
    const out = await turn([{ type: "text", text: "hello there friend." }]);
    expect(out.spent).toMatchObject([{ input: 1, output: 1, task: "chat" }]);
  });
});
