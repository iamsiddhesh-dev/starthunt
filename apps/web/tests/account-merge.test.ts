// Signing in to an account that has its own resume drops the guest's, and the
// screen has to know, to say so.

import { describe, expect, it, vi } from "vitest";
import { profiles, users } from "@/db/schema";
import { mergeUsers } from "@/lib/account/merge";
import { db } from "@/lib/db";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});

const person = async (isAnonymous: boolean, resumeText?: string | null) => {
  const [{ id }] = await db.insert(users).values({ isAnonymous }).returning({ id: users.id });
  if (resumeText !== undefined) await db.insert(profiles).values({ userId: id, resumeText });
  return id;
};

const keptAccountResume = async (guest: string | null | undefined, account: string | null | undefined) => {
  const result = await mergeUsers(await person(true, guest), await person(false, account));
  return result.merged && result.keptAccountResume;
};

vi.mock("@/lib/storage", () => ({ listUserFiles: async () => [], removeFiles: async () => 0 }));

describe("mergeUsers and resumes", () => {
  it("says the account's resume was kept when both had one", async () => {
    expect(await keptAccountResume("guest resume", "account resume")).toBe(true);
  });

  it.each([
    ["the guest had none", null, "account resume"],
    ["the guest had no profile", undefined, "account resume"],
    ["the account had no profile", "guest resume", undefined],
    ["the account's profile had no resume", "guest resume", null],
  ])("says nothing when %s", async (_, guest, account) => {
    expect(await keptAccountResume(guest, account)).toBe(false);
  });
});
