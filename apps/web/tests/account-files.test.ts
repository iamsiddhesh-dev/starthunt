// A resume file must never outlive the person's data. Files are kept under the
// id of whoever uploaded them, and signing in can change who that is.

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { profiles, users } from "@/db/schema";
import { deleteAccount } from "@/lib/account/delete";
import { mergeUsers } from "@/lib/account/merge";
import { db } from "@/lib/db";

const VECTOR = [1, ...Array<number>(1023).fill(0)];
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
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  embedTexts: async () => [VECTOR],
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

describe("signing in to an account that has no resume", () => {
  const facts = { name: "Meera", skills: ["Go"], projects: [], experience: [], education: [], seniority: "junior" };

  it("takes the guest's resume over, with its file, and builds the profile again", async () => {
    const guest = await person(true, "guest.pdf");
    await db.update(profiles).set({ resumeFacts: facts, linkedinText: "guest linkedin" }).where(eq(profiles.userId, guest));
    const account = await person(false);
    await db.insert(profiles).values({ userId: account, name: "Meera I", linkedinText: "account linkedin", embedding: [...VECTOR].reverse() });

    expect(await mergeUsers(guest, account)).toMatchObject({ merged: true, keptAccountResume: false });

    const rows = await db.select().from(profiles).where(eq(profiles.userId, account));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "Meera I",
      linkedinText: "account linkedin",
      resumePath: `${guest}/guest.pdf`,
      resumeText: "guest.pdf",
      skills: ["Go"],
      seniority: "junior",
      embedding: VECTOR,
    });
    expect([...bucket]).toEqual([`${guest}/guest.pdf`]);
  });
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
