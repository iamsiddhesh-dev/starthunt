// Streaming through a chain: a model can be swapped only until it shows
// something, and a reply that breaks after that keeps the words already sent.

import { streamText, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { breaker } from "../src/breaker";
import { fallbackModel, type ChatModelChoice, type ProviderModel } from "../src/chain";
import { usageMiddleware, withAttemptSink, withUsageSink, type AttemptEvent, type LlmCallUsage } from "../src/usage";

beforeEach(() => {
  breaker.reset();
  vi.useRealTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const usage = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 20, text: 20, reasoning: 0 },
};
const finish = { type: "finish" as const, finishReason: { unified: "stop" as const, raw: "stop" }, usage };
const text = (delta: string) => ({ type: "text-delta" as const, id: "0", delta });
const open = { type: "text-start" as const, id: "0" };

type Step = object | "hang" | Error;

/** A model whose stream plays `steps`: a part, a broken connection or silence. */
function model(steps: Step[]) {
  return new MockLanguageModelV4({
    doStream: async () => {
      const queue = [...steps];
      return {
        stream: new ReadableStream({
          pull(controller) {
            const step = queue.shift();
            if (step === undefined) return controller.close();
            if (step === "hang") return new Promise<void>(() => {});
            if (step instanceof Error) return controller.error(step);
            controller.enqueue(step as never);
          },
        }),
      };
    },
  });
}

const chain = (...models: MockLanguageModelV4[]): ChatModelChoice[] =>
  models.map((m, i) => ({
    model: wrapLanguageModel({ model: m, middleware: usageMiddleware({ provider: "groq", model: `m${i}`, ownKey: false }) }),
    provider: "groq",
    keyId: "k1",
    modelId: `m${i}`,
  }));

async function read(entries: ChatModelChoice[], opts: { idleMs?: number } = {}) {
  const attempts: AttemptEvent[] = [];
  const spent: LlmCallUsage[] = [];
  const out = { text: "", errors: [] as unknown[] };
  await withAttemptSink(
    (a) => attempts.push(a),
    () =>
      withUsageSink(
        (u) => spent.push(u),
        async () => {
          const result = streamText({
            model: fallbackModel(entries, opts) as ProviderModel,
            prompt: "hi",
            maxRetries: 0,
            onError: () => {},
          });
          for await (const part of result.stream) {
            if (part.type === "text-delta") out.text += part.text;
            if (part.type === "error") out.errors.push(part.error);
          }
        },
      ),
  );
  return { ...out, attempts, spent };
}

const busy = () => Object.assign(new Error("429 rate limit"), { statusCode: 429 });

describe("before the first word", () => {
  it("leaves a model that refuses the request for the next one", async () => {
    const refuses = new MockLanguageModelV4({ doStream: async () => Promise.reject(busy()) });
    const out = await read(chain(refuses, model([open, text("hello"), finish])));
    expect(out.text).toBe("hello");
    expect(out.errors).toEqual([]);
    expect(out.attempts.map((a) => a.outcome)).toEqual(["busy", "ok"]);
  });

  it("leaves a model that sends an error inside the stream", async () => {
    const overloaded = model([{ type: "error", error: { message: "model is over capacity" } }]);
    const out = await read(chain(overloaded, model([open, text("hello"), finish])));
    expect(out.text).toBe("hello");
    expect(out.errors).toEqual([]);
  });

  it("leaves a model whose stream drops", async () => {
    const out = await read(chain(model([new Error("terminated")]), model([open, text("hello"), finish])));
    expect(out.text).toBe("hello");
  });

  it("leaves a model that says nothing at all", async () => {
    const out = await read(chain(model([]), model([open, text("hello"), finish])));
    expect(out.text).toBe("hello");
  });

  it("leaves a model that does not start within its time limit", async () => {
    vi.useFakeTimers();
    const done = read(chain(model(["hang"]), model([open, text("hello"), finish])));
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await done).text).toBe("hello");
  });
});

describe("after the first word", () => {
  it("keeps the words, reports the break and does not ask another model", async () => {
    const next = model([open, text("again"), finish]);
    const out = await read(chain(model([open, text("half a"), new Error("terminated")]), next));
    expect(out.text).toBe("half a");
    expect(out.errors).toHaveLength(1);
    expect(next.doStreamCalls).toHaveLength(0);
    expect(out.attempts.map((a) => a.outcome)).toEqual(["network"]);
  });

  it("gives up on a reply that goes quiet", async () => {
    const out = await read(chain(model([open, text("half a"), "hang"])), { idleMs: 30 });
    expect(out.text).toBe("half a");
    expect(out.errors).toHaveLength(1);
    expect(out.attempts.map((a) => a.outcome)).toEqual(["timeout"]);
  });

  it("tries a model that keeps breaking last", async () => {
    const entries = () => chain(model([open, text("half"), new Error("terminated")]), model([open, text("whole"), finish]));
    for (let i = 0; i < 3; i++) await read(entries());
    expect((await read(entries())).text).toBe("whole");
  });
});

describe("counting a streamed call", () => {
  it("counts the tokens and the attempt once the reply has ended", async () => {
    const out = await read(chain(model([open, text("hello"), finish])));
    expect(out.spent).toMatchObject([{ input: 100, output: 20, task: "chat" }]);
    expect(out.attempts).toMatchObject([{ outcome: "ok", input: 100, output: 20 }]);
    expect(out.attempts[0].firstMs).toBeGreaterThanOrEqual(0);
  });
});
