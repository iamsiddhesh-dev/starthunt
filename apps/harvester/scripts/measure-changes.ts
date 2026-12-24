// How many jobs on company boards read differently from what we stored at the
// last harvest, and so would need a new vector. Reads 150 boards and stores
// nothing. The harvest runs daily, so this is about one day of changes.
//
//   pnpm --filter harvester measure:changes

import { jobEmbeddingText, mapLimit } from "@starthunt/core";
import { createDb } from "@starthunt/db";
import { companies, jobs } from "@starthunt/db/schema";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { fetchJobs } from "../src/sources/ats";
import type { AtsType } from "../src/sources/types";

const BOARDS = 150;
const COHERE_TEXTS_PER_CALL = 48; // EMBED_BATCH in apps/web/scripts/embed-jobs.ts

async function main() {
  const db = createDb(process.env.DATABASE_URL!);
  const [{ last }] = await db.select({ last: sql<string>`max(${jobs.lastSeenAt})::text` }).from(jobs);
  const withVector = and(eq(jobs.isActive, true), isNotNull(jobs.embedding), isNull(jobs.duplicateOf));
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(jobs).where(withVector);
  const boards = await db
    .select()
    .from(companies)
    .where(and(eq(companies.atsStatus, "found"), isNotNull(companies.atsSlug)))
    // The same boards each time, in no particular order.
    .orderBy(sql`md5(${companies.id}::text)`)
    .limit(BOARDS);
  const stored = await db
    .select({
      companyId: jobs.companyId,
      source: jobs.source,
      externalId: jobs.externalId,
      title: jobs.title,
      location: jobs.location,
      description: jobs.description,
    })
    .from(jobs)
    .where(and(withVector, inArray(jobs.companyId, boards.map((b) => b.id))));
  const key = (companyId: string, source: string, id: string) => `${companyId}|${source}|${id}`;
  const before = new Map(stored.map((j) => [key(j.companyId, j.source, j.externalId), j]));

  let compared = 0;
  let changed = 0;
  let failed = 0;
  const by: Record<string, [changed: number, compared: number]> = {};
  await mapLimit(boards, 8, async (c) => {
    const found = await fetchJobs(c.atsType as AtsType, c.atsSlug!).catch(() => null);
    if (!found) return void failed++;
    const text = (j: { title: string; location: string | null; description: string | null }) =>
      jobEmbeddingText({ ...j, companyName: c.name, teamSize: c.teamSize }).replaceAll("\u0000", "");
    for (const j of found) {
      const old = before.get(key(c.id, j.source, j.externalId));
      if (!old) continue;
      const tally = (by[j.source] ??= [0, 0]);
      compared++;
      tally[1]++;
      if (text(old) !== text(j)) {
        changed++;
        tally[0]++;
      }
    }
  });
  const share = compared ? changed / compared : 0;
  const perDay = Math.round(share * total);
  console.log(`last harvest ${last}, now ${new Date().toISOString()}`);
  console.log(`${boards.length} boards read, ${failed} failed. ${changed} of ${compared} jobs changed (${(share * 100).toFixed(2)}%).`);
  console.log(by);
  console.log(
    `Over all ${total} jobs with a vector: about ${perDay}, or ${Math.ceil(perDay / COHERE_TEXTS_PER_CALL)} Cohere calls.`,
  );
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
