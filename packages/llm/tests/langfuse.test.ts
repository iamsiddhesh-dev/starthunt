// What leaves the app for Langfuse, checked on the spans themselves.

import { context, ROOT_CONTEXT, trace, TraceFlags } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace-base";
import { generateText, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tryInOrder } from "../src/chain";
import { setTraceExporter, startRequestTrace } from "../src/langfuse";
import { usageMiddleware } from "../src/usage";

const exporter = new InMemorySpanExporter();
// Keep the spans after a flush, which would otherwise clear them.
const spans = () => exporter.getFinishedSpans();

beforeAll(() => {
  vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-test");
  vi.stubEnv("LANGFUSE_SECRET_KEY", "sk-test");
  // Sentry registers a context manager, so the test does too.
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  setTraceExporter(exporter);
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  exporter.reset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const model = (name: string, fail?: Error) =>
  wrapLanguageModel({
    model: new MockLanguageModelV4({
      doGenerate: async () => {
        if (fail) throw fail;
        return {
          content: [{ type: "text", text: "REPLY-TEXT" }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 10, noCache: 8, cacheRead: 2, cacheWrite: 0 },
            outputTokens: { total: 3, text: 3, reasoning: 0 },
          },
          warnings: [],
        };
      },
    }),
    middleware: usageMiddleware({ provider: "groq", model: name, ownKey: false }),
  });

async function turn() {
  const t = startRequestTrace("chat turn");
  const entries = [
    { keyId: "k", model: model("big", Object.assign(new Error("429 ERROR-TEXT"), { statusCode: 429 })) },
    { keyId: "k", model: model("small") },
  ];
  await t.run(() => tryInOrder(entries, ({ model: m }) => generateText({ model: m, prompt: "PROMPT-TEXT", maxRetries: 0 })));
  t.end("ok");
  return t;
}

const everything = () => JSON.stringify(spans().map((s) => [s.name, s.attributes, s.events, s.status]));

describe("request trace", () => {
  it("sends one record with every attempt under it, and no text", async () => {
    const t = await turn();
    await t.flush();

    expect(spans().map((s) => s.name).sort()).toEqual(["chat", "chat", "chat turn"]);
    const root = spans().find((s) => s.name === "chat turn")!;
    for (const child of spans().filter((s) => s !== root)) {
      expect(child.parentSpanContext?.spanId).toBe(root.spanContext().spanId);
    }
    const all = everything();
    expect(all).toContain('"langfuse.observation.metadata.failedOver":"1"');
    expect(all).toContain("big");
    for (const text of ["PROMPT-TEXT", "REPLY-TEXT", "ERROR-TEXT"]) expect(all).not.toContain(text);
  });

  it("is still recorded when the request around it is not sampled", async () => {
    const t = await turn();
    const unsampled = { traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: TraceFlags.NONE };
    await context.with(trace.setSpanContext(ROOT_CONTEXT, unsampled), () => t.flush());

    expect(spans()).toHaveLength(3);
    expect(spans()[0].spanContext().traceId).not.toBe(unsampled.traceId);
  });

  it("sends nothing for a request that asked no model", async () => {
    const t = startRequestTrace("chat turn");
    t.end("ok");
    await t.flush();
    expect(spans()).toHaveLength(0);
  });

  it("sends nothing twice", async () => {
    const t = await turn();
    await t.flush();
    const first = spans().length;
    await t.flush();
    expect(spans()).toHaveLength(first);
  });
});
