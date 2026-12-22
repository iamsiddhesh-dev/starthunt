// A profile save must not depend on the embedding service being up, and a
// vector must never outlive the text it was made from.

import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profiles, users } from "@/db/schema";
import { profileSnapshot, runChatTurn } from "@/lib/chat/agent";
import { db } from "@/lib/db";
import { embedStoredProfile, saveProfile } from "@/lib/profile/save";
import { consume } from "@/lib/usage/quota";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
vi.mock("@/lib/usage/quota", () => ({
  consume: vi.fn(async () => ({ allowed: true, used: 1, limit: 20, exempt: false })),
  refund: vi.fn(),
  quotaMessage: () => "",
}));

const model = new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [
      {
        type: "tool-call",
        toolCallId: "1",
        toolName: "searchJobs",
        input: JSON.stringify({ roleFocus: "backend", locationPref: "local", teamSizeBucket: "any" }),
      },
    ],
    finishReason: { unified: "tool-calls", raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
    warnings: [],
  }),
});
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  chatModelChain: () => [{ model, provider: "groq", keyId: "k1" }],
}));

const USER = "11111111-1111-4111-8111-111111111111";
const VECTOR = [1, ...Array<number>(1023).fill(0)];

const resume = (skills: string[]) => ({
  name: "Aarav",
  skills,
  projects: [],
  experience: [],
  education: [],
  seniority: "junior",
  yearsOfExperience: 2,
  isCurrentStudent: false,
  location: "Pune, India",
  email: null,
  phone: null,
});

let calls = 0;
function cohere(up: boolean) {
  vi.stubGlobal("fetch", async () => {
    calls++;
    if (!up) return new Response("unavailable", { status: 503 });
    return Response.json({ embeddings: { float: [VECTOR] } });
  });
}

const stored = async () => (await db.select().from(profiles).where(eq(profiles.userId, USER)))[0];

beforeEach(async () => {
  calls = 0;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await db.insert(users).values({ id: USER }).onConflictDoNothing();
  await db.delete(profiles);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("saving a profile while the embedding service is down", () => {
  it("stores it without a vector, after one request", async () => {
    cohere(false);
    const saved = await saveProfile(USER, { resumeFacts: resume(["TypeScript"]) });

    expect(saved.canSearch).toBe(true);
    expect(calls).toBe(1);
    expect((await stored()).skills).toEqual(["TypeScript"]);
    expect((await stored()).embedding).toBeNull();
    expect(profileSnapshot(await stored()).hasProfile && profileSnapshot(await stored())).toMatchObject({
      canSearch: true,
    });
  });

  it("drops the old vector when the text it came from changed", async () => {
    cohere(true);
    await saveProfile(USER, { resumeFacts: resume(["TypeScript"]) });
    cohere(false);
    await saveProfile(USER, { resumeFacts: resume(["Go"]) });

    expect((await stored()).embedding).toBeNull();
  });

  it("keeps the vector, and makes no request, when the text is the same", async () => {
    cohere(true);
    await saveProfile(USER, { resumeFacts: resume(["TypeScript"]) });
    cohere(false);
    calls = 0;
    await saveProfile(USER, { name: "Aarav M" });

    expect(calls).toBe(0);
    expect((await stored()).name).toBe("Aarav M");
    expect((await stored()).embedding).not.toBeNull();
  });

  it("does not offer a search on a name alone", async () => {
    cohere(true);
    const saved = await saveProfile(USER, { name: "Aarav" });

    expect(saved.canSearch).toBe(false);
    expect(calls).toBe(0);
    expect((await stored()).embedding).toBeNull();
  });
});

describe("a profile saved without a vector", () => {
  beforeEach(async () => {
    cohere(false);
    await saveProfile(USER, { resumeFacts: resume(["TypeScript"]) });
  });

  it("gets one once the service is back", async () => {
    cohere(true);
    expect(await embedStoredProfile(await stored())).toEqual(VECTOR);
    expect((await stored()).embedding).toEqual(VECTOR);
  });

  it("says so in the chat, at no cost to the search quota, while it is still down", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await runChatTurn({
      history: [{ role: "user", content: "search now" }],
      emit: () => {},
      userId: USER,
      isAnonymous: true,
    });

    expect(result.text).toContain("profile is saved");
    expect(consume).not.toHaveBeenCalled();
  });
});
