// What happens when a model is busy, broken or gone. A search turn used to spend
// most of its 45s sleeping through rate limits while another model sat idle.

import { generateText, stepCountIs, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { fallbackModel, tryInOrder, type ChatModelChoice } from "@/lib/llm";

vi.mock("@/lib/db", () => ({ db: {} }));

const apiError = (statusCode: number, retryAfter?: string) =>
  Object.assign(new Error(`provider said ${statusCode}`), {
    statusCode,
    responseHeaders: retryAfter ? { "retry-after": retryAfter } : undefined,
  });

const entries = [
  { keyId: "k1", name: "big" },
  { keyId: "k1", name: "small" },
  { keyId: "k2", name: "backup" },
];

// Answers each entry from its own script: an Error is thrown, a string returned.
function scripted(script: Record<string, (Error | string)[]>) {
  const calls: string[] = [];
  const call = async ({ name }: { name: string }) => {
    calls.push(name);
    const next = script[name].shift()!;
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, call };
}

describe("tryInOrder", () => {
  it("leaves a busy model at once for the next one", async () => {
    const { calls, call } = scripted({ big: [apiError(429, "30")], small: ["ok"] });
    const started = Date.now();
    expect(await tryInOrder(entries, call)).toBe("ok");
    expect(calls).toEqual(["big", "small"]);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it("waits and goes round again only when every entry is busy", async () => {
    const { calls, call } = scripted({
      big: [apiError(429, "0.2"), "ok"],
      small: [apiError(429, "30")],
      backup: [apiError(401)],
    });
    expect(await tryInOrder(entries, call)).toBe("ok");
    expect(calls).toEqual(["big", "small", "backup", "big"]);
  });

  it("gives up when the wait asked for is too long, reporting busy and not the bad backup", async () => {
    const { call } = scripted({
      big: [apiError(429, "60")],
      small: [apiError(429, "90")],
      backup: [apiError(401)],
    });
    await expect(tryInOrder(entries, call)).rejects.toThrow("429");
  });

  it("does not let a backup's own quirk replace the busy error", async () => {
    const { call } = scripted({ big: [apiError(429, "60")], small: [apiError(400)], backup: [apiError(400)] });
    await expect(tryInOrder(entries, call)).rejects.toThrow("429");
  });

  it("does not treat an unpaid provider as busy", async () => {
    const { calls, call } = scripted({ big: [apiError(402)], small: [apiError(400)] });
    await expect(tryInOrder(entries, call)).rejects.toThrow("400");
    expect(calls).toEqual(["big", "small"]);
  });

  it("skips every entry that shares a rejected key", async () => {
    const { calls, call } = scripted({ big: [apiError(401)], backup: ["ok"] });
    expect(await tryInOrder(entries, call)).toBe("ok");
    expect(calls).toEqual(["big", "backup"]);
  });

  it("moves past a retired model", async () => {
    const { call } = scripted({ big: [apiError(404)], small: ["ok"] });
    expect(await tryInOrder(entries, call)).toBe("ok");
  });

  it("stops waiting as soon as the caller's deadline passes", async () => {
    const { call } = scripted({
      big: [apiError(429, "10")],
      small: [apiError(429, "10")],
      backup: [apiError(429, "10")],
    });
    const started = Date.now();
    await expect(tryInOrder(entries, call, AbortSignal.timeout(100))).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("throws a bug in our own request without trying anything else", async () => {
    const { calls, call } = scripted({ big: [apiError(400)] });
    await expect(tryInOrder(entries, call)).rejects.toThrow("400");
    expect(calls).toEqual(["big"]);
  });
});

describe("fallbackModel", () => {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };

  it("switches model in the middle of a turn without running a tool twice", async () => {
    let bigCalls = 0;
    const big = new MockLanguageModelV4({
      doGenerate: async () => {
        if (++bigCalls > 1) throw apiError(429, "30");
        return {
          content: [{ type: "tool-call", toolCallId: "1", toolName: "search", input: "{}" }],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        };
      },
    });
    const small = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "found 3" }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }),
    });
    const search = vi.fn(async () => ({ count: 3 }));

    const result = await generateText({
      model: fallbackModel([
        { model: big, provider: "groq", keyId: "k1" },
        { model: small, provider: "groq", keyId: "k1" },
      ] as ChatModelChoice[]),
      prompt: "find jobs",
      tools: { search: tool({ inputSchema: z.object({}), execute: search }) },
      stopWhen: stepCountIs(3),
      maxRetries: 0,
    });

    expect(result.text).toBe("found 3");
    expect(search).toHaveBeenCalledTimes(1);
  });
});
