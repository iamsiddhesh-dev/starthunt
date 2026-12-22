// Every try at every model is reported, failures included.

import { generateText, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tryInOrder } from "../src/chain";
import { classifyAttempt } from "../src/errors";
import { usageMiddleware, withAttemptSink, withTask, type AttemptEvent } from "../src/usage";

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const apiError = (statusCode: number, message = `provider said ${statusCode}`) =>
  Object.assign(new Error(message), { statusCode });

function model(name: string, fail?: Error) {
  return wrapLanguageModel({
    model: new MockLanguageModelV4({
      doGenerate: async () => {
        if (fail) throw fail;
        return {
          content: [{ type: "text", text: "ok" }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 3, text: 3, reasoning: 0 },
          },
          warnings: [],
        };
      },
    }),
    middleware: usageMiddleware({ provider: "groq", model: name, ownKey: false }),
  });
}

describe("attempt events", () => {
  it("reports the failed try and the one that answered, as one call", async () => {
    const seen: AttemptEvent[] = [];
    const entries = [
      { keyId: "k1", model: model("big", apiError(429)) },
      { keyId: "k1", model: model("small") },
    ];
    await withAttemptSink(
      (a) => seen.push(a),
      () =>
        withTask(
          "rerank",
          () => tryInOrder(entries, ({ model: m }) => generateText({ model: m, prompt: "secret resume text", maxRetries: 0 })),
          "rerank@1",
        ),
    );
    expect(seen).toMatchObject([
      { task: "rerank", promptId: "rerank@1", model: "big", position: 0, outcome: "busy", status: 429 },
      { task: "rerank", model: "small", position: 1, outcome: "ok", input: 10, output: 3 },
    ]);
    expect(seen[0].callId).toBe(seen[1].callId);
    // Numbers and labels only: nothing that was sent or said.
    expect(JSON.stringify(seen)).not.toContain("secret resume text");
  });

  it("gives two calls two ids", async () => {
    const seen: AttemptEvent[] = [];
    const entries = [{ keyId: "k1", model: model("big") }];
    await withAttemptSink(
      (a) => seen.push(a),
      async () => {
        for (let i = 0; i < 2; i++) {
          await tryInOrder(entries, ({ model: m }) => generateText({ model: m, prompt: "x" }));
        }
      },
    );
    expect(new Set(seen.map((a) => a.callId)).size).toBe(2);
  });
});

describe("classifyAttempt", () => {
  it.each([
    [apiError(429), "busy"],
    [apiError(503), "server"],
    [apiError(401), "key"],
    [apiError(402), "payment"],
    [apiError(404), "gone"],
    [apiError(400), "bug"],
    [apiError(400, "Failed to validate JSON"), "schema"],
    [new Error("Cannot connect to API: getaddrinfo ENOTFOUND api.groq.com"), "network"],
    [Object.assign(new Error("aborted"), { name: "AbortError" }), "timeout"],
    [new Error("This model is currently experiencing high demand"), "busy"],
    [new TypeError("x is not a function"), "bug"],
  ])("%s", (err, expected) => {
    expect(classifyAttempt(err)).toBe(expected);
  });

  it("calls anything a timeout once the caller's deadline has passed", () => {
    expect(classifyAttempt(apiError(500), true)).toBe("timeout");
  });
});
