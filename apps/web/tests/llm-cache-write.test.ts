// A model answer is paid for. Failing to save it for next time must not lose it.

import { expect, it, vi } from "vitest";
import { z } from "zod";
import { extractStructured } from "@/lib/llm";

vi.mock("@/lib/llm/cache", () => ({
  readCache: async () => null,
  writeCache: async () => {
    throw new Error("database is down");
  },
}));
vi.mock("@/lib/report", () => ({ reportError: vi.fn() }));
vi.mock("@starthunt/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@starthunt/llm")>()),
  generateStructured: async () => ({ name: "Aarav" }),
}));

it("returns the answer when it could not be cached", async () => {
  const answer = await extractStructured({
    task: "resumeExtraction",
    prompt: "a resume",
    schema: z.object({ name: z.string() }),
    cacheTtlMs: 1000,
    cacheScope: "script",
  });
  expect(answer).toEqual({ name: "Aarav" });
});
