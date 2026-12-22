// The rolling summary runs before the reply, inside the same turn: it has to
// give up with the turn, and spend the user's own key when they have one.

import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatModelChain } from "@/lib/llm";
import { summarizeTurns } from "@/lib/chat/summarize";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  chatModelChain: vi.fn(),
}));

const says = (text: string) =>
  new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
  });
const hangs = new MockLanguageModelV4({ doGenerate: () => new Promise<never>(() => {}) });
const chain = (...models: MockLanguageModelV4[]) =>
  vi.mocked(chatModelChain).mockReturnValue(models.map((model) => ({ model, provider: "groq", keyId: "k1" })));

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("summarizeTurns", () => {
  it("gives up when the turn's deadline passes", async () => {
    chain(hangs);
    await expect(
      summarizeTurns([{ role: "user", content: "hi" }], undefined, { signal: AbortSignal.timeout(50) }),
    ).rejects.toThrow();
  }, 3000);

  it("runs on the user's own key", async () => {
    chain(says("note"));
    await summarizeTurns([{ role: "user", content: "hi" }], undefined, { caller: { groq: "gsk_own" } });
    expect(chatModelChain).toHaveBeenLastCalledWith({ groq: "gsk_own" });
  });

  it("asks the next model when one says nothing", async () => {
    chain(says("  "), says("they want remote roles"));
    expect(await summarizeTurns([{ role: "user", content: "hi" }])).toBe("they want remote roles");
  });
});
