// A file we cannot read must leave the profile, and the resume behind it, exactly
// as they were.

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { profiles, users } from "@/db/schema";
import { POST } from "@/app/api/profile/route";
import { db } from "@/lib/db";

const USER = "11111111-1111-4111-8111-111111111111";
const FACTS = { name: "Aarav Mehta", skills: ["TypeScript"], projects: [], experience: [], education: [], seniority: "junior" };
const VECTOR = [1, ...Array<number>(1023).fill(0)];

const bucket = new Set<string>();
const charged: number[] = [];
let model: "up" | "down" = "up";
let savingFails = false;

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
vi.mock("@/lib/user", () => ({ getOrCreateUser: async () => USER }));
vi.mock("@/lib/keys/store", () => ({ keyringFor: async () => ({}) }));
vi.mock("@/lib/usage/tokens", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/tokens")>()),
  tokenBudget: async () => ({ allowed: true, used: 0, limit: 1 }),
  chargeTokens: async (_: string, n: number) => void charged.push(n),
}));
vi.mock("@/lib/storage", () => ({
  uploadResume: async (userId: string, _: Buffer, kind: string) => {
    const path = `${userId}/new.${kind}`;
    bucket.add(path);
    return path;
  },
  removeFiles: async (paths: string[]) => paths.filter((path) => bucket.delete(path)).length,
}));
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  extractStructured: async () => {
    if (model === "down") throw new Error("429 rate limited by a provider");
    return FACTS;
  },
  embedTexts: async () => [VECTOR],
}));
vi.mock("@/lib/profile/save", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/profile/save")>();
  return {
    ...real,
    saveProfile: async (...args: Parameters<typeof real.saveProfile>) => {
      if (savingFails) throw new Error("database is down");
      return real.saveProfile(...args);
    },
  };
});
vi.spyOn(console, "error").mockImplementation(() => {});
vi.spyOn(console, "log").mockImplementation(() => {});

const send = (field: string, content: string | Uint8Array<ArrayBuffer>, name: string, type: string) => {
  const form = new FormData();
  form.set(field, new File([content], name, { type }));
  return POST(new Request("https://site.test/api/profile", { method: "POST", body: form }));
};
const sendText = (content: string) => send("resume", content, "../../evil.html", "text/plain");
const stored = async () => (await db.select().from(profiles).where(eq(profiles.userId, USER)))[0];

const OLD = {
  userId: USER,
  resumePath: `${USER}/old.pdf`,
  resumeText: "old resume",
  resumeFacts: { ...FACTS, skills: ["Go"] },
  linkedinText: "old linkedin",
};

beforeEach(async () => {
  model = "up";
  savingFails = false;
  charged.length = 0;
  bucket.clear();
  bucket.add(OLD.resumePath);
  await db.insert(users).values({ id: USER }).onConflictDoNothing();
  await db.delete(profiles);
  await db.insert(profiles).values(OLD);
});

describe("a file that cannot be read", () => {
  it.each([
    ["the model is down", () => ((model = "down"), sendText("Aarav Mehta, TypeScript")), 503, "on my side"],
    ["the file is empty of text", () => sendText("  \n "), 422, "no text in it"],
    ["the PDF is damaged", () => send("resume", "not a pdf", "cv.pdf", "application/pdf"), 422, "damaged"],
    ["the LinkedIn PDF is damaged", () => send("linkedin", "not a pdf", "li.pdf", "application/pdf"), 422, "damaged"],
    ["it is a picture", () => send("resume", "x", "cv.png", "image/png"), 400, "Unsupported"],
  ])("changes nothing when %s", async (_, upload, status, says) => {
    const res = await upload();
    expect(res.status).toBe(status);
    expect((await res.json()).error).toContain(says);
    expect(await stored()).toMatchObject(OLD);
    expect([...bucket]).toEqual([OLD.resumePath]);
  });

  it("still counts the tokens the failed reading used", async () => {
    model = "down";
    await sendText("Aarav Mehta");
    expect(charged).toHaveLength(1);
  });

  it("answers a request with no file in it", async () => {
    const res = await POST(new Request("https://site.test/api/profile", { method: "POST", body: "{}" }));
    expect(res.status).toBe(400);
  });
});

describe("a file that can be read", () => {
  it("replaces the old resume and its file, and keeps the rest", async () => {
    const res = await sendText("Aarav Mehta\u0000, TypeScript");
    expect(await res.json()).toMatchObject({ canSearch: true, replacedResume: true });
    expect(await stored()).toMatchObject({
      resumePath: `${USER}/new.txt`,
      resumeText: "Aarav Mehta, TypeScript",
      skills: ["TypeScript"],
      linkedinText: "old linkedin",
    });
    expect([...bucket]).toEqual([`${USER}/new.txt`]);
  });

  it("does not leave the new file behind when the profile cannot be saved", async () => {
    savingFails = true;
    await expect(sendText("Aarav Mehta, TypeScript")).rejects.toThrow("database is down");
    expect([...bucket]).toEqual([OLD.resumePath]);
  });
});
