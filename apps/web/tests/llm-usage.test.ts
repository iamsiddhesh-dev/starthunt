// Every model call is counted, labelled with its task, and handed to whoever is
// collecting for the current request.

import { generateText, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { usageMiddleware, withTask, withUsageSink, type LlmCallUsage } from "@/lib/llm/usage";

function model(input: number, cached: number, output: number, reasoning: number) {
  return wrapLanguageModel({
    model: new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: input, noCache: input - cached, cacheRead: cached, cacheWrite: 0 },
          outputTokens: { total: output, text: output - reasoning, reasoning },
        },
        warnings: [],
        response: { headers: { "x-ratelimit-limit-requests": "1000", "x-ratelimit-remaining-tokens": "7000" } },
      }),
    }),
    middleware: usageMiddleware({ provider: "groq", model: "openai/gpt-oss-120b", ownKey: false }),
  });
}

describe("usage recording", () => {
  it("reports cached and reasoning tokens and Groq's limit headers", async () => {
    const seen: LlmCallUsage[] = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    await withUsageSink((u) => seen.push(u), () =>
      withTask("rerank", () => generateText({ model: model(2000, 1500, 400, 300), prompt: "x" })),
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      task: "rerank",
      input: 2000,
      cached: 1500,
      output: 400,
      reasoning: 300,
      ownKey: false,
      limitRequestsDay: 1000,
      remainingTokensMinute: 7000,
    });
  });

  it("labels calls outside any task as chat and reaches every enclosing sink", async () => {
    const outer: LlmCallUsage[] = [];
    const inner: LlmCallUsage[] = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    await withUsageSink((u) => outer.push(u), () =>
      withUsageSink((u) => inner.push(u), async () => {
        await generateText({ model: model(10, 0, 5, 0), prompt: "a" });
        await generateText({ model: model(20, 0, 5, 0), prompt: "b" });
      }),
    );
    expect(inner.map((u) => u.task)).toEqual(["chat", "chat"]);
    expect(outer.map((u) => u.input)).toEqual([10, 20]);
  });

  it("never lets a failing sink fail the call", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await withUsageSink(
      () => {
        throw new Error("sink broke");
      },
      () => generateText({ model: model(1, 0, 1, 0), prompt: "x" }),
    );
    expect(result.text).toBe("ok");
  });
});
