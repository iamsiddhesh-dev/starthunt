// A resume file must never outlive the person's data. Files are kept under the
// id of whoever uploaded them, and signing in can change who that is.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { profiles, users } from "@/db/schema";
import { deleteAccount } from "@/lib/account/delete";
import { mergeUsers } from "@/lib/account/merge";
import { db } from "@/lib/db";

const bucket = new Set<string>();
let storageDown = false;

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
vi.mock("@/lib/storage", () => ({
  listUserFiles: async (id: string) => {
    if (storageDown) throw new Error("storage is down");
    return [...bucket].filter((path) => path.startsWith(`${id}/`));
  },
  removeFiles: async (paths: string[]) => paths.filter((path) => bucket.delete(path)).length,
}));
vi.mock("@/lib/supabase/admin", () => ({ adminClient: () => null }));
vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

/** Someone with a profile, and a file in the bucket when they have a resume. */
async function person(isAnonymous: boolean, file?: string) {
  const [{ id }] = await db.insert(users).values({ isAnonymous }).returning({ id: users.id });
  const resumePath = file ? `${id}/${file}` : null;
  if (resumePath) {
    bucket.add(resumePath);
    await db.insert(profiles).values({ userId: id, resumePath, resumeText: file });
  }
  return id;
}

beforeEach(() => {
  bucket.clear();
  storageDown = false;
});

describe("resume files and signing in", () => {
  it("removes a guest's file when the account keeps its own resume", async () => {
    const guest = await person(true, "guest.pdf");
    const account = await person(false, "account.pdf");
    await mergeUsers(guest, account);
    expect([...bucket]).toEqual([`${account}/account.pdf`]);
  });

  it("keeps a guest's file when the account takes that resume over, until the account is deleted", async () => {
    const guest = await person(true, "guest.pdf");
    bucket.add(`${guest}/older.pdf`);
    const account = await person(false);
    await mergeUsers(guest, account);
    expect([...bucket]).toEqual([`${guest}/guest.pdf`]);

    expect((await deleteAccount(account)).storageObjects).toBe(1);
    expect(bucket.size).toBe(0);
  });

  it("still moves everything when the storage service is down", async () => {
    const guest = await person(true, "guest.pdf");
    const account = await person(false, "account.pdf");
    storageDown = true;
    expect((await mergeUsers(guest, account)).merged).toBe(true);
  });

  it("deletes the file the profile points to even when the folder cannot be listed", async () => {
    const guest = await person(true, "guest.pdf");
    storageDown = true;
    await deleteAccount(guest);
    expect(bucket.size).toBe(0);
  });
});
