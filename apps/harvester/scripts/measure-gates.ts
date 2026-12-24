// How many open jobs hold a years or student rule that differs from what the code
// reads today. A harvest rewrites every job it sees, so after a change to the
// rules this should fall to near zero by the next day. Reads only.
//
//   pnpm --filter harvester measure:gates

import { requiredYears, requiresActiveEnrollment } from "@starthunt/core";
import { createDb } from "@starthunt/db";
import { jobs } from "@starthunt/db/schema";
import { and, asc, eq, gt } from "drizzle-orm";

const PAGE = 2_000;
// What someone with no experience is shown (seniorityDefaults in packages/core).
const BEGINNER_YEARS = 2;

async function main() {
  const db = createDb(process.env.DATABASE_URL!);
  const by: Record<string, number> = {};
  let last = "00000000-0000-0000-0000-000000000000";
  let read = 0;
  let years = 0;
  let student = 0;
  let opened = 0;
  let closed = 0;
  for (;;) {
    const rows = await db
      .select({ id: jobs.id, source: jobs.source, text: jobs.description, years: jobs.requiredYears, student: jobs.requiresEnrollment })
      .from(jobs)
      .where(and(eq(jobs.isActive, true), gt(jobs.id, last)))
      .orderBy(asc(jobs.id))
      .limit(PAGE);
    if (!rows.length) break;
    last = rows[rows.length - 1].id;
    read += rows.length;
    for (const row of rows) {
      const stored = row.years ?? 0;
      const now = requiredYears(row.text) ?? 0;
      if ((row.student ?? false) !== requiresActiveEnrollment(row.text)) student++;
      if (stored === now) continue;
      years++;
      by[row.source] = (by[row.source] ?? 0) + 1;
      if (stored > BEGINNER_YEARS && now <= BEGINNER_YEARS) opened++;
      if (stored <= BEGINNER_YEARS && now > BEGINNER_YEARS) closed++;
    }
  }
  console.log(`${read} open jobs read. Years rule out of date: ${years}. Student rule out of date: ${student}.`);
  console.log(`For a beginner, ${opened} are wrongly hidden and ${closed} wrongly shown.`);
  if (years) console.log(by);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
