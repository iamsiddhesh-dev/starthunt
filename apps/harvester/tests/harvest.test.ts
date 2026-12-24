import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "@starthunt/db/testing";
import { applications, companies, jobs, matches, profiles, runs, users } from "@starthunt/db/schema";
import { harvestBoards, type BoardDeps } from "../src/stages/boards";
import { harvestCompanies } from "../src/stages/companies";
import { markDuplicates } from "../src/stages/dedupe";
import { expireStale } from "../src/stages/expire";
import { harvestHimalayas } from "../src/stages/himalayas";
import { sweepLinks } from "../src/stages/links";
import { pruneClosed } from "../src/stages/prune";
import type { NormalizedJob, SourceCompany } from "../src/sources/types";

let db: Awaited<ReturnType<typeof createTestDb>>;
const NOW = new Date("2026-12-11T00:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

// One database for the file: running the migrations takes seconds.
beforeAll(async () => {
  db = await createTestDb();
}, 60_000);

beforeEach(async () => {
  await db.delete(applications);
  await db.delete(matches);
  await db.delete(runs);
  await db.delete(profiles);
  await db.delete(users);
  await db.delete(jobs);
  await db.delete(companies);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const company = (name: string): SourceCompany => ({
  name,
  slug: name.toLowerCase(),
  website: `https://${name.toLowerCase()}.test`,
  source: "yc",
  ycBatch: null,
  teamSize: 10,
  industries: [],
  regions: [],
});

const job = (externalId: string, extra: Partial<NormalizedJob> = {}): NormalizedJob => ({
  source: "ashby",
  externalId,
  title: "Software Engineer",
  description: "We want 3+ years of experience.",
  location: "Remote",
  isRemote: true,
  employmentType: null,
  salaryMin: null,
  salaryMax: null,
  applyUrl: `https://jobs.test/${externalId}`,
  postedAt: daysAgo(1),
  ...extra,
});

async function targetsFor(...names: string[]) {
  const got = await harvestCompanies(db, [{ name: "yc", load: async () => names.map(company) }]);
  return got.targets;
}

const linkOk = async () => "ok" as const;

const deps = (boards: Record<string, NormalizedJob[] | Error | null>): BoardDeps => ({
  check: linkOk,
  resolve: async (c) => (c.slug! in boards ? { type: "ashby", slug: c.slug!, via: "guess" } : null),
  fetch: async (_type, slug) => {
    const board = boards[slug];
    if (board instanceof Error) throw board;
    return board ?? null;
  },
});

const rows = () => db.select().from(jobs).orderBy(jobs.externalId);

describe("boards", () => {
  it("harvests the rest when one company throws", async () => {
    const targets = await targetsFor("Acme", "Bust", "Core");
    const stats = await harvestBoards(
      db,
      targets,
      deps({ acme: [job("a1")], bust: new Error("getaddrinfo ENOTFOUND"), core: [job("c1")] }),
      { now: NOW },
    );
    expect(stats).toMatchObject({ ok: 2, failed: 1, inserted: 2 });
    expect((await rows()).map((r) => r.externalId)).toEqual(["a1", "c1"]);
    const [bust] = await db.select().from(companies).where(eq(companies.name, "Bust"));
    expect(bust.atsStatus).toBe("error");
  });

  it("counts a company that hangs as failed", async () => {
    const targets = await targetsFor("Slow");
    const hang: BoardDeps = { resolve: () => new Promise(() => {}), fetch: async () => [], check: linkOk };
    const stats = await harvestBoards(db, targets, hang, { now: NOW, timeoutMs: 20 });
    expect(stats.failed).toBe(1);
  });

  it("writes the gates and the link check with each job", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: [job("a1")] }), { now: NOW });
    const [row] = await rows();
    expect(row).toMatchObject({
      requiredYears: 3,
      requiresEnrollment: false,
      dedupeKey: "acme|software engineer",
      linkStatus: "ok",
      linkCheckedAt: NOW,
    });
  });

  it("vouches for no link on a board whose job page is switched off", async () => {
    const off = { ...deps({ acme: [job("a1"), job("a2")] }), check: async () => "dead" as const };
    await harvestBoards(db, await targetsFor("Acme"), off, { now: NOW });
    expect((await rows()).map((r) => [r.linkStatus, r.linkCheckedAt])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it("stores 0 years for a description that asks for none, and no future date", async () => {
    const found = job("a1", { description: "Nice team.", postedAt: new Date("2027-05-01") });
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: [found] }), { now: NOW });
    expect((await rows())[0]).toMatchObject({ requiredYears: 0, postedAt: NOW });
  });

  it("uses the remembered board, updates its jobs and closes the ones gone", async () => {
    const first = await targetsFor("Acme");
    await harvestBoards(db, first, deps({ acme: [job("a1"), job("a2")] }), { now: daysAgo(1) });

    const resolve = vi.fn(async () => null);
    const again = await targetsFor("Acme");
    const stats = await harvestBoards(
      db,
      again,
      {
        resolve,
        check: linkOk,
        fetch: async () => [
          job("a1", { title: "Engineer II", description: "New text." }),
          job("a1", { title: "Engineer II", description: "New text." }),
        ],
      },
      { now: NOW },
    );

    expect(resolve).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ seen: 1, inserted: 0, closed: 1 });
    expect((await rows()).map((r) => [r.title, r.description, r.isActive])).toEqual([
      ["Engineer II", "New text.", true],
      ["Software Engineer", "We want 3+ years of experience.", false],
    ]);
  });

  it("drops a job's vector when its text changes, and only then", async () => {
    const harvest = async (found: NormalizedJob) =>
      harvestBoards(db, await targetsFor("Acme"), deps({ acme: [found] }), { now: NOW });
    const vector = async () => {
      const [row] = await rows();
      return [row.embedding !== null, row.embeddingModel, row.embeddedAt !== null];
    };
    await harvest(job("a1", { location: null }));
    await db.update(jobs).set({ embedding: Array(1024).fill(0.1), embeddingModel: "m", embeddedAt: NOW });

    await harvest(job("a1", { location: null, applyUrl: "https://jobs.test/moved" }));
    expect(await vector()).toEqual([true, "m", true]);

    await harvest(job("a1", { location: "Pune" }));
    expect(await vector()).toEqual([false, null, false]);
  });

  it("keeps a board's jobs for a week of failures, then forgets the board", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: [job("a1")] }), { now: daysAgo(10) });
    const down = deps({});

    const early = await harvestBoards(db, await targetsFor("Acme"), down, { now: daysAgo(8) });
    expect(early.failed).toBe(1);
    expect((await db.select().from(companies))[0]).toMatchObject({ atsStatus: "error", atsSlug: "acme" });

    await harvestBoards(db, await targetsFor("Acme"), down, { now: NOW });
    expect((await db.select().from(companies))[0]).toMatchObject({ atsStatus: "not_found", atsSlug: null });
    expect((await rows())[0].isActive).toBe(true); // expiry's job, not this stage's
  });

  it("does not look again for a board it lately found missing", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({}), { now: daysAgo(1) });
    const resolve = vi.fn(async () => null);
    const stats = await harvestBoards(db, await targetsFor("Acme"), { resolve, fetch: async () => null, check: linkOk }, { now: NOW });
    expect(stats.skipped).toBe(1);
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe("companies", () => {
  it("goes on when one source fails, and keeps companies with a known board", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: [job("a1")] }), { now: NOW });
    const got = await harvestCompanies(db, [
      { name: "yc", load: async () => Promise.reject(new Error("down")) },
      { name: "speedrun", load: async () => [company("Beta"), company("Beta")] },
    ]);
    expect(got.sourceErrors).toEqual(["yc: down"]);
    expect(got.added).toBe(1);
    expect(got.targets.map((t) => t.company.name).sort()).toEqual(["Acme", "Beta"]);
  });
});

describe("feed, dedupe, links and expiry", () => {
  const entry = (name: string, id: string, title = "Software Engineer") => ({
    company: { ...company(name), website: null, source: "curated" as const },
    job: job(id, { source: "himalayas", title }),
  });

  it("hides the feed's copy of a board job", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: [job("a1")] }), { now: NOW });
    await harvestHimalayas(db, [entry("Acme Inc", "h1"), entry("Other", "h2")], NOW);

    expect(await markDuplicates(db)).toBe(1);
    const [board, dup, other] = await rows();
    expect(dup.duplicateOf).toBe(board.id);
    expect(other.duplicateOf).toBeNull();
    expect(dup.linkStatus).toBeNull();

    // Once the board's link is dead, or the job closed, the feed's copy is the
    // only one left.
    await db.update(jobs).set({ linkStatus: "dead" }).where(eq(jobs.id, board.id));
    expect(await markDuplicates(db)).toBe(0);
    await db.update(jobs).set({ linkStatus: "ok", isActive: false }).where(eq(jobs.id, board.id));
    expect(await markDuplicates(db)).toBe(0);
  });

  it("fails the stage on an empty feed", async () => {
    await expect(harvestHimalayas(db, [], NOW)).rejects.toThrow("nothing");
  });

  it("checks only board links nobody vouched for lately", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: [job("a1")] }), { now: daysAgo(1) });
    await harvestBoards(db, await targetsFor("Beta"), deps({ beta: [job("b1")] }), { now: NOW });
    await harvestHimalayas(db, [entry("Other", "h1")], NOW);
    const check = vi.fn(async () => "dead" as const);

    expect(await sweepLinks(db, { now: NOW, check })).toEqual({ checked: 1, dead: 1 });
    expect(check).toHaveBeenCalledWith("https://jobs.test/a1");
    expect((await rows()).map((r) => r.linkStatus)).toEqual(["dead", "ok", null]);
  });

  it("expires board and feed rows a week after they were last listed", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: [job("a1")] }), { now: daysAgo(8) });
    await harvestHimalayas(db, [entry("Other", "h1")], daysAgo(8));
    await harvestHimalayas(db, [entry("Newer", "h2", "Designer")], daysAgo(6));

    expect(await expireStale(db, NOW)).toBe(2);
    expect((await rows()).map((r) => r.isActive)).toEqual([false, false, true]);
  });
});

describe("prune", () => {
  const board = ["gone", "matched", "applied", "recent", "open"].map((id) => job(id));
  const vector = Array.from({ length: 1024 }, () => 0.1);

  it("empties long-closed jobs, except those a user's records point at", async () => {
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: board }), { now: daysAgo(15) });
    await db.update(jobs).set({ embedding: vector, embeddingModel: "m", isActive: false });
    await db.update(jobs).set({ isActive: true }).where(eq(jobs.externalId, "open"));
    await db.update(jobs).set({ lastSeenAt: daysAgo(13) }).where(eq(jobs.externalId, "recent"));
    const id = new Map((await rows()).map((r) => [r.externalId, r.id]));
    const [user] = await db.insert(users).values({}).returning();
    const [profile] = await db.insert(profiles).values({ userId: user.id }).returning();
    const [run] = await db.insert(runs).values({ userId: user.id, profileId: profile.id }).returning();
    await db.insert(matches).values({ runId: run.id, jobId: id.get("matched")! });
    await db.insert(applications).values({ userId: user.id, jobId: id.get("applied")! });

    expect(await pruneClosed(db, NOW)).toBe(1);
    const emptied = (await rows()).filter((r) => r.description === null);
    expect(emptied.map((r) => [r.externalId, r.embedding, r.embeddingModel, r.title])).toEqual([
      ["gone", null, null, "Software Engineer"],
    ]);
    expect(await pruneClosed(db, NOW)).toBe(0);

    // Listed again, it gets its text back.
    await harvestBoards(db, await targetsFor("Acme"), deps({ acme: board }), { now: NOW });
    const [gone] = await db.select().from(jobs).where(eq(jobs.externalId, "gone"));
    expect([gone.isActive, gone.description]).toEqual([true, "We want 3+ years of experience."]);
  });
});
