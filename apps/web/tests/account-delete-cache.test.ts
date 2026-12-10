// "Delete my data" must take the cached model answers built from a user's
// resume, and only that user's. The user id is also inside each row's hash, so
// before llm_cache.user_id existed these rows could not be found at all.

import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { llmCache, users } from "@/db/schema";
import { deleteAccount } from "@/lib/account/delete";
import { mergeUsers } from "@/lib/account/merge";
import { db } from "@/lib/db";
import { readCache, writeCache } from "@/lib/llm/cache";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
vi.mock("@/lib/storage", () => ({ listUserFiles: vi.fn(async () => []), removeFiles: vi.fn(async () => 0) }));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => null }));

const DAY = 24 * 60 * 60 * 1000;
const newUser = async (isAnonymous = true) =>
  (await db.insert(users).values({ isAnonymous }).returning({ id: users.id }))[0].id;
const cachedFor = async (userId: string) =>
  (await db.select({ id: llmCache.id }).from(llmCache).where(eq(llmCache.userId, userId))).length;

describe("llm_cache and account deletion", () => {
  it("stores the user id for a user scope and nothing for a script scope", async () => {
    const userId = await newUser();
    await writeCache(userId, "resumeExtraction", "resume text", { name: "A" });
    await writeCache("script", "resumeExtraction", "resume text", { name: "script" });

    expect(await cachedFor(userId)).toBe(1);
    const scriptRows = await db.select({ userId: llmCache.userId }).from(llmCache);
    expect(scriptRows.filter((r) => r.userId === null)).toHaveLength(1);
  });

  it("deletes the user's cached answers and leaves other users' alone", async () => {
    const leaving = await newUser();
    const staying = await newUser();
    await writeCache(leaving, "resumeExtraction", "their resume", { name: "Leaving" });
    await writeCache(leaving, "hardening", "their resume", { ok: true });
    await writeCache(staying, "resumeExtraction", "other resume", { name: "Staying" });

    const result = await deleteAccount(leaving);

    expect(result.cachedResults).toBe(2);
    expect(await cachedFor(leaving)).toBe(0);
    expect(await readCache(staying, "resumeExtraction", "other resume", DAY)).toEqual({ name: "Staying" });
  });

  it("moves cached rows to the surviving account on merge, so a later delete finds them", async () => {
    const anon = await newUser(true);
    const google = await newUser(false);
    await writeCache(anon, "resumeExtraction", "anon resume", { name: "Anon" });

    const merged = await mergeUsers(anon, google);
    expect(merged.merged).toBe(true);
    expect(await cachedFor(google)).toBe(1);

    expect((await deleteAccount(google)).cachedResults).toBe(1);
  });
});
