// Fills the gate columns and dedupe key for rows stored before the harvester
// computed them. Later harvests keep them current.

import { and, eq, isNull, sql } from "drizzle-orm";
import type { AnyDb } from "@starthunt/db";
import { companies, jobs } from "@starthunt/db/schema";
import { dedupeKey, requiredYears, requiresActiveEnrollment } from "@starthunt/core";
import { withDbRetry } from "./retry";

/** Works through active rows not computed yet, a chunk at a time, so it can be stopped and run again. */
export async function backfillGates(db: AnyDb, chunk = 500, log: (m: string) => void = () => {}): Promise<number> {
  let done = 0;
  for (;;) {
    const rows = await withDbRetry(() =>
      db
        .select({ id: jobs.id, title: jobs.title, description: jobs.description, company: companies.name })
        .from(jobs)
        .innerJoin(companies, eq(jobs.companyId, companies.id))
        .where(and(eq(jobs.isActive, true), isNull(jobs.requiresEnrollment)))
        .limit(chunk),
    );
    if (rows.length === 0) return done;

    const values = rows.map(
      (r) =>
        sql`(${r.id}::uuid, ${requiredYears(r.description) ?? 0}::int, ${requiresActiveEnrollment(r.description)}::boolean, ${dedupeKey(r.company, r.title)}::text)`,
    );
    // One statement a chunk: an UPDATE per row is a round trip per row.
    await withDbRetry(() =>
      db.execute(sql`
        update jobs set required_years = v.years, requires_enrollment = v.enrollment, dedupe_key = v.key
          from (values ${sql.join(values, sql`, `)}) as v(id, years, enrollment, key)
         where jobs.id = v.id`),
    );
    done += rows.length;
    log(`  ${done} rows`);
  }
}
