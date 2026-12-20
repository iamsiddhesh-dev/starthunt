// Closed jobs are never offered again, but their text and vector fill a 500 MB
// database. After two weeks both are erased. The row stays, with its title and
// link, and a job that comes back gets them again on the next harvest.

import { and, eq, isNotNull, lt, notExists, or, sql } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { applications, jobs, matches } from "@starthunt/db/schema";
import { withDbRetry } from "../retry";

/** Days since a closed job was last listed before its content is erased. */
export const PRUNE_AFTER_DAYS = 14;

/** Closed long enough, still holding content, and nothing of a user's points at it. */
export function prunable(db: AnyDb, now: Date) {
  return and(
    eq(jobs.isActive, false),
    lt(jobs.lastSeenAt, new Date(now.getTime() - PRUNE_AFTER_DAYS * 86_400_000)),
    or(isNotNull(jobs.description), isNotNull(jobs.embedding), isNotNull(jobs.embeddingBge)),
    notExists(db.select({ one: sql`1` }).from(matches).where(eq(matches.jobId, jobs.id))),
    notExists(db.select({ one: sql`1` }).from(applications).where(eq(applications.jobId, jobs.id))),
  );
}

export async function pruneClosed(db: AnyDb, now: Date = new Date()): Promise<number> {
  const rows = await withDbRetry(() =>
    db
      .update(jobs)
      .set({ description: null, embedding: null, embeddingBge: null, embeddingModel: null, embeddedAt: null })
      .where(prunable(db, now))
      .returning({ id: jobs.id }),
  );
  return rows.length;
}
