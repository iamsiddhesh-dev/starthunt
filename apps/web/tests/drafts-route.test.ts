// Writing a draft spends the same free model time as the chat, so it comes out
// of the same daily share.

import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { companies, drafts, jobs, matches, profiles, runs, usageCounters, users } from "@/db/schema";
import { POST } from "@/app/api/drafts/route";
import { generateDrafts } from "@/lib/agent/drafts";
import { db } from "@/lib/db";
import { recordUsage } from "@/lib/llm/usage";
import { TOKEN_ACTION, tokenLimit } from "@/lib/usage/tokens";
import { getOrCreateUser } from "@/lib/user";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});
vi.mock("@/lib/user", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user")>()),
  getOrCreateUser: vi.fn(),
}));
vi.mock("@/lib/agent/drafts", () => ({ generateDrafts: vi.fn() }));
vi.mock("@/lib/keys/store", () => ({ keyringFor: vi.fn(async () => ({})) }));

const USER = "11111111-1111-4111-8111-111111111111";
const written = { email: { subject: "s", body: "new" }, linkedin: { body: "l" } };
let matchId: string;

const post = async (body: string) => {
  const res = await POST(new Request("http://test/api/drafts", { method: "POST", body }));
  return { status: res.status, body: (await res.json()) as { error?: string } };
};
const ask = () => post(JSON.stringify({ matchId, regenerate: true }));
const spent = async () => {
  const [row] = await db
    .select({ count: usageCounters.count })
    .from(usageCounters)
    .where(and(eq(usageCounters.userId, USER), eq(usageCounters.action, TOKEN_ACTION)));
  return row?.count ?? 0;
};
// What a model call reports while the draft is written.
const spend = () =>
  recordUsage({
    task: "draftGeneration",
    provider: "groq",
    model: "openai/gpt-oss-120b",
    input: 1000,
    cached: 0,
    output: 100,
    reasoning: 0,
    ownKey: false,
  } as Parameters<typeof recordUsage>[0]);

beforeAll(async () => {
  await db.insert(users).values({ id: USER });
  const [company] = await db.insert(companies).values({ name: "Acme", source: "yc" }).returning();
  const [job] = await db
    .insert(jobs)
    .values({ companyId: company.id, source: "ashby", externalId: "1", title: "Engineer" })
    .returning();
  const [profile] = await db.insert(profiles).values({ userId: USER }).returning();
  const [run] = await db.insert(runs).values({ userId: USER, profileId: profile.id }).returning();
  const [match] = await db.insert(matches).values({ runId: run.id, jobId: job.id }).returning();
  matchId = match.id;
}, 60_000);

beforeEach(async () => {
  await db.delete(usageCounters);
  vi.mocked(getOrCreateUser).mockResolvedValue(USER);
  vi.mocked(generateDrafts).mockReset().mockImplementation(async () => {
    spend();
    return written;
  });
});

describe("writing a draft", () => {
  it("counts what it used, and what a failed one used", async () => {
    expect((await ask()).status).toBe(200);
    expect(await spent()).toBe(1100);
    vi.mocked(generateDrafts).mockImplementation(async () => {
      spend();
      throw new Error("busy");
    });
    expect((await ask()).status).toBe(502);
    expect(await spent()).toBe(2200);
    // The pair they had is still there.
    expect(await db.select().from(drafts)).toHaveLength(2);
  });

  it("is refused once the day's share is gone", async () => {
    await db
      .insert(usageCounters)
      .values({ userId: USER, day: new Date().toISOString().slice(0, 10), action: TOKEN_ACTION, count: tokenLimit(false) });
    expect((await ask()).status).toBe(429);
    expect(generateDrafts).not.toHaveBeenCalled();
  });

  it.each(["{", "null", "{}", '{"matchId":5}'])("answers 400 to %s", async (body) => {
    expect((await post(body)).status).toBe(400);
  });
});
