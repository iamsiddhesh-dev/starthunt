// Cached prompts carry a user's resume or profile, so an answer cached for one
// user must be invisible to every other.

import { describe, expect, it, vi } from "vitest";
import { readCache, writeCache } from "@/lib/llm/cache";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});

const HOUR = 60 * 60 * 1000;

describe("llm cache", () => {
  it("serves an answer back to the user it was computed for, and nobody else", async () => {
    await writeCache("user-a", "rerank", "same prompt", { score: 91 });

    expect(await readCache("user-a", "rerank", "same prompt", HOUR)).toEqual({ score: 91 });
    expect(await readCache("user-b", "rerank", "same prompt", HOUR)).toBeNull();
  });

  it("keeps two users' answers to the same prompt side by side", async () => {
    await writeCache("user-c", "hardening", "shared prompt", { owner: "c" });
    await writeCache("user-d", "hardening", "shared prompt", { owner: "d" });

    expect(await readCache("user-c", "hardening", "shared prompt", HOUR)).toEqual({ owner: "c" });
    expect(await readCache("user-d", "hardening", "shared prompt", HOUR)).toEqual({ owner: "d" });
  });
});
