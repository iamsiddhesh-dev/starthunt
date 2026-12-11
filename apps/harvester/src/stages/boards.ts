// Pulls every company's job board. One company's failure is counted and logged,
// and the run goes on.

import type { AnyDb } from "@starthunt/db";
import { mapLimit } from "@starthunt/core";
import { atsPlan } from "../ats-cache";
import { isolate } from "../isolate";
import { closeMissingJobs, setAts, upsertJobs } from "../store";
import type { LinkStatus } from "../soft404";
import type { AtsResolution, AtsType, NormalizedJob, SourceCompany } from "../sources/types";
import type { Target } from "./companies";

export type BoardDeps = {
  resolve: (c: SourceCompany) => Promise<AtsResolution | null>;
  fetch: (type: AtsType, slug: string) => Promise<NormalizedJob[] | null>;
  check: (url: string) => Promise<LinkStatus>;
};

export type BoardStats = {
  total: number;
  ok: number;
  failed: number;
  skipped: number;
  seen: number;
  inserted: number;
  closed: number;
};

const DAY = 86_400_000;
// A board that has not answered for this long is gone, not having a bad day.
const GIVE_UP_AFTER = 7 * DAY;

type Result = { outcome: "ok" | "failed" | "skipped"; seen?: number; inserted?: number; closed?: number };

async function harvestOne(db: AnyDb, t: Target, deps: BoardDeps, now: Date): Promise<Result> {
  const plan = atsPlan(t, now);
  if (plan === "skip") return { outcome: "skipped" };

  let board: { type: AtsType; slug: string; jobs: NormalizedJob[] } | null = null;
  if (plan === "cached") {
    const type = t.atsType as AtsType;
    const jobs = await deps.fetch(type, t.atsSlug!);
    if (jobs) board = { type, slug: t.atsSlug!, jobs };
  }
  if (!board) {
    const hit = await deps.resolve(t.company);
    const jobs = hit ? await deps.fetch(hit.type, hit.slug) : null;
    if (hit && jobs) board = { type: hit.type, slug: hit.slug, jobs };
  }

  if (!board) {
    const hadBoard = plan === "cached";
    if (hadBoard && t.atsCheckedAt && now.getTime() - t.atsCheckedAt.getTime() < GIVE_UP_AFTER) {
      // `atsCheckedAt` stays at the last good fetch, so the wait can run out.
      await setAts(db, t.id, { atsStatus: "error" });
      return { outcome: "failed" };
    }
    await setAts(db, t.id, { atsType: null, atsSlug: null, atsStatus: "not_found", atsCheckedAt: now });
    return { outcome: "ok" };
  }

  await setAts(db, t.id, { atsType: board.type, atsSlug: board.slug, atsStatus: "found", atsCheckedAt: now });
  // Some companies switch their hosted job page off while the API still lists
  // the jobs. One link tells: if it is dead, none of them is vouched for, and
  // the link stage and the search check them one by one.
  const sample = board.jobs.find((j) => j.applyUrl)?.applyUrl;
  const listedLinks = !sample || (await deps.check(sample)) !== "dead";
  const { seen, inserted } = await upsertJobs(db, { id: t.id, name: t.company.name }, board.jobs, now, {
    listedLinks,
  });
  const closed = await closeMissingJobs(
    db,
    t.id,
    board.type,
    board.jobs.map((j) => j.externalId),
  );
  return { outcome: "ok", seen, inserted, closed };
}

export async function harvestBoards(
  db: AnyDb,
  targets: Target[],
  deps: BoardDeps,
  { concurrency = 16, timeoutMs = 90_000, now = new Date() } = {},
): Promise<BoardStats> {
  const stats: BoardStats = { total: targets.length, ok: 0, failed: 0, skipped: 0, seen: 0, inserted: 0, closed: 0 };
  let done = 0;
  await mapLimit(targets, concurrency, async (t) => {
    const out = await isolate(() => harvestOne(db, t, deps, now), timeoutMs);
    if (out.ok) {
      stats[out.value.outcome]++;
      stats.seen += out.value.seen ?? 0;
      stats.inserted += out.value.inserted ?? 0;
      stats.closed += out.value.closed ?? 0;
    } else {
      stats.failed++;
      console.error(`  ${t.company.name}:`, out.error instanceof Error ? out.error.message : out.error);
      // Best effort: the database may be what failed.
      await isolate(() => setAts(db, t.id, { atsStatus: "error" }), 10_000);
    }
    if (++done % 200 === 0) console.log(`  ...${done}/${targets.length} (${stats.failed} failed)`);
  });
  return stats;
}
