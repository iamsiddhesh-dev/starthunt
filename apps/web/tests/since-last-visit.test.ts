// What someone who comes back is told, and only about their own things.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { applications, companies, jobs, matches, profiles, runs, users } from "@/db/schema";
import { hydrateJobCards } from "@/lib/chat/conversations";
import { sinceLastVisit } from "@/lib/chat/since";
import { db } from "@/lib/db";
import { seenPatch } from "@/lib/user";

vi.mock("@/lib/db", async () => {
  const { createTestDb } = await import("./helpers/db");
  return { db: await createTestDb() };
});

const ME = "77777777-7777-4777-8777-777777777777";
const OTHER = "88888888-8888-4888-8888-888888888888";
const embedding = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : 0));
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
let applied = "";
let matchId = "";

beforeAll(async () => {
  await db.insert(users).values([
    { id: ME, previousSeenAt: daysAgo(3) },
    { id: OTHER },
  ]);
  const [profile] = await db
    .insert(profiles)
    .values({
      userId: ME,
      resumePath: "x",
      embedding,
      skills: ["TypeScript"],
      resumeFacts: { yearsOfExperience: 2, isCurrentStudent: false, projects: [], experience: [], education: [] },
    })
    .returning();
  const [run] = await db
    .insert(runs)
    .values({ userId: ME, profileId: profile.id, roleFocus: "any", filters: { locationPref: "anywhere" } })
    .returning();
  const [{ id: companyId }] = await db.insert(companies).values({ name: "Acme", source: "yc" }).returning();
  const row = (title: string, firstSeen: Date, extra: Partial<typeof jobs.$inferInsert> = {}) => ({
    companyId,
    source: "ashby",
    externalId: title,
    title,
    postedAt: firstSeen,
    firstSeenAt: firstSeen,
    embedding,
    ...extra,
  });
  const inserted = await db
    .insert(jobs)
    .values([
      row("Old Engineer", daysAgo(10)),
      row("New Engineer", daysAgo(1)),
      row("Newer Engineer", daysAgo(1)),
      row("Needs Ten Years", daysAgo(1), { requiredYears: 10 }),
      row("Applied Engineer", daysAgo(1)),
      row("Staff Engineer", daysAgo(1)),
    ])
    .returning();
  applied = inserted[4].id;
  await db.insert(applications).values({ userId: ME, jobId: applied, status: "applied", nextFollowupAt: daysAgo(1) });
  const [match] = await db.insert(matches).values({ runId: run.id, jobId: applied, score: 80 }).returning();
  matchId = match.id;
});

describe("since the last visit", () => {
  it("counts new openings for the last search, without the gated, senior and applied ones", async () => {
    const summary = await sinceLastVisit(ME);
    expect(summary.newJobs).toBe(2);
    expect(summary.closest.map((j) => j.title).sort()).toEqual(["New Engineer", "Newer Engineer"]);
    expect(summary.closest[0]).not.toHaveProperty("score");
    expect(summary.followups).toMatchObject([{ title: "Applied Engineer", status: "applied" }]);
  });

  it("says nothing to someone on a first visit, or about another person", async () => {
    expect(await sinceLastVisit(OTHER)).toEqual({ newJobs: 0, closest: [], followups: [] });
  });
});

describe("a card from a stored thread", () => {
  it("knows they have applied", async () => {
    const [card] = await hydrateJobCards(ME, [matchId]);
    expect(card.applied).toBe(true);
  });
});

describe("when a visit starts", () => {
  const now = new Date("2026-06-01T12:00:00Z");
  const hoursAgo = (n: number) => new Date(now.getTime() - n * 60 * 60 * 1000);

  it("keeps the old time after six hours away", () => {
    expect(seenPatch(hoursAgo(7), now)).toEqual({ previousSeenAt: hoursAgo(7), lastSeenAt: now });
  });

  it("only moves the last-seen time within a visit", () => {
    expect(seenPatch(hoursAgo(2), now)).toEqual({ lastSeenAt: now });
    expect(seenPatch(hoursAgo(0.5), now)).toEqual({});
  });

  it("has nothing to keep for someone new", () => {
    expect(seenPatch(null, now)).toEqual({ lastSeenAt: now });
  });
});
