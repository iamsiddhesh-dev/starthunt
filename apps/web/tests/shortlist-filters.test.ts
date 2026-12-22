// The search's SQL filters on the columns the harvester fills.

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { companies, jobs } from "@/db/schema";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});

const embedding = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0));
const opts = { userId: "u", roleFocus: "any", locationPref: "anywhere" as const };
const anyone = { maxYears: 2, isCurrentStudent: false };

beforeAll(async () => {
  const { db } = await import("@/lib/db");
  const [{ id: companyId }] = await db.insert(companies).values({ name: "Acme", source: "yc" }).returning();
  const row = (externalId: string, extra: Partial<typeof jobs.$inferInsert> = {}) => ({
    companyId,
    source: "ashby",
    externalId,
    title: externalId,
    postedAt: new Date(),
    embedding,
    ...extra,
  });
  const [original] = await db.insert(jobs).values(row("not-computed-yet")).returning();
  await db.insert(jobs).values([
    row("fits", { requiredYears: 2, requiresEnrollment: false, linkStatus: "ok", linkCheckedAt: new Date() }),
    row("too-senior", { requiredYears: 3 }),
    row("students-only", { requiresEnrollment: true }),
    row("dead-link", { linkStatus: "dead" }),
    row("duplicate", { duplicateOf: original.id }),
    row("checked-long-ago", { linkStatus: "ok", linkCheckedAt: new Date(Date.now() - 30 * 3_600_000) }),
  ]);
}, 60_000);

async function shortlist(gates?: typeof anyone) {
  const { shortlistByVector } = await import("@/lib/agent/match");
  const rows = await shortlistByVector(opts, false, null, embedding, 50, gates);
  return new Map(rows.map((r) => [r.cand.title, r.linkFresh]));
}

describe("shortlist filters", () => {
  it("drops what the candidate cannot get, and keeps rows not computed yet", async () => {
    expect([...(await shortlist(anyone)).keys()].sort()).toEqual(["checked-long-ago", "fits", "not-computed-yet"]);
  });

  // A resume can read as 2.5 years; the column it is compared with is an integer.
  it("takes a part year of experience", async () => {
    const got = await shortlist({ ...anyone, maxYears: 2.5 });
    expect([got.has("fits"), got.has("too-senior")]).toEqual([true, false]);
  });

  it("keeps student roles for a student", async () => {
    expect((await shortlist({ ...anyone, isCurrentStudent: true })).has("students-only")).toBe(true);
  });

  it("without gate values, drops only duplicates and dead links", async () => {
    const got = await shortlist();
    expect(got.has("too-senior")).toBe(true);
    expect(got.has("dead-link") || got.has("duplicate")).toBe(false);
  });

  it("ranks by the vector column it is given", async () => {
    const { db } = await import("@/lib/db");
    const { shortlistByVector } = await import("@/lib/agent/match");
    const other = embedding.map((_, i) => (i === 1 ? 1 : 0));
    await db.update(jobs).set({ embeddingBge: other }).where(eq(jobs.title, "fits"));
    await db.update(jobs).set({ embeddingBge: embedding }).where(eq(jobs.title, "checked-long-ago"));

    const rows = await shortlistByVector(opts, false, null, other, 50, anyone, jobs.embeddingBge);
    // Rows with no vector in that column are left out.
    expect(rows.map((r) => [r.cand.title, r.vectorScore])).toEqual([
      ["fits", 1],
      ["checked-long-ago", 0],
    ]);
  });

  it("marks a link fresh only if checked in the last day", async () => {
    const got = await shortlist(anyone);
    expect([got.get("fits"), got.get("checked-long-ago"), got.get("not-computed-yet")]).toEqual([true, false, false]);
  });
});
