// The search's SQL filters on the columns the harvester fills.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { companies, jobs } from "@/db/schema";
import type { JdGateValues, MatchOptions } from "@/lib/agent/match";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});

const embedding = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0));
const opts: MatchOptions = { userId: "u", roleFocus: "any", locationPref: "anywhere" };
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
    row("Software Engineering Intern"),
    row("Internal Tools Engineer"),
    row("in Bhopal", { location: "Bhopal, Madhya Pradesh" }),
    row("in Indianapolis", { location: "Indianapolis, Indiana" }),
    row("checked-long-ago", { linkStatus: "ok", linkCheckedAt: new Date(Date.now() - 30 * 3_600_000) }),
  ]);
}, 60_000);

async function shortlist(gates?: JdGateValues, more: Partial<MatchOptions> = {}, home: string | null = null) {
  const { shortlistByVector } = await import("@/lib/agent/match");
  const rows = await shortlistByVector({ ...opts, ...more }, false, home, embedding, 50, gates);
  return new Map(rows.map((r) => [r.cand.title, r.linkFresh]));
}

describe("shortlist filters", () => {
  it("drops what the candidate cannot get, and keeps rows not computed yet", async () => {
    const got = await shortlist(anyone);
    for (const title of ["checked-long-ago", "fits", "not-computed-yet"]) expect(got.has(title)).toBe(true);
    for (const title of ["too-senior", "students-only", "dead-link", "duplicate"]) expect(got.has(title)).toBe(false);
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

  it("marks a link fresh only if checked in the last day", async () => {
    const got = await shortlist(anyone);
    expect([got.get("fits"), got.get("checked-long-ago"), got.get("not-computed-yet")]).toEqual([true, false, false]);
  });

  it("keeps internships for students, beginners and people who ask for one", async () => {
    const title = "Software Engineering Intern";
    const past = { ...anyone, dropInternships: true };
    expect((await shortlist(anyone)).has(title)).toBe(true);
    expect((await shortlist({ ...past, isCurrentStudent: true })).has(title)).toBe(true);
    expect((await shortlist(past, { roleFocus: "internship" })).has(title)).toBe(true);
    const got = await shortlist(past);
    expect([got.has(title), got.has("Internal Tools Engineer")]).toEqual([false, true]);
  });

  it("knows an Indian city, and does not take Indiana for India", async () => {
    const got = await shortlist(anyone, { locationPref: "local" }, "Nashik");
    expect([got.has("in Bhopal"), got.has("in Indianapolis")]).toEqual([true, false]);
  });
});
