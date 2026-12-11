// A feed's copy of a job that is also on the company's own board points at the
// board's row, and searches show only that one. Two rows from one board with the
// same title are left alone: they are usually two cities.

import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { jobs } from "@starthunt/db/schema";
import { withDbRetry } from "../retry";

const original = sql`(
  select o.id from jobs o
   where o.dedupe_key = jobs.dedupe_key and o.is_active and o.source <> 'himalayas'
     and o.link_status is distinct from 'dead'
   order by o.first_seen_at, o.id
   limit 1
)`;

/** Sets `duplicateOf` on the feed's rows and returns how many active rows have it. */
export async function markDuplicates(db: AnyDb): Promise<number> {
  await withDbRetry(() =>
    db
      .update(jobs)
      .set({ duplicateOf: original })
      .where(
        and(eq(jobs.source, "himalayas"), eq(jobs.isActive, true), sql`${jobs.duplicateOf} is distinct from ${original}`),
      ),
  );
  const rows = await withDbRetry(() =>
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(jobs)
      .where(and(eq(jobs.isActive, true), isNotNull(jobs.duplicateOf))),
  );
  return rows[0].n;
}
