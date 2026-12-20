// Prints the harvest numbers in docs/NUMBERS.md. Read-only.
//
//   pnpm --filter harvester measure:harvest

import { desc, sql } from "drizzle-orm";
import { createDb } from "@starthunt/db";
import { companies, harvestRuns, jobs } from "@starthunt/db/schema";
import { consecutiveDays, jobsPerDay, runMinutes } from "../src/metrics";
import { prunable } from "../src/stages/prune";

const db = createDb(process.env.DATABASE_URL!);

const pct = (part: number, whole: number) => (whole ? `${((100 * part) / whole).toFixed(1)}%` : "n/a");

async function main() {
  const runs = await db.select().from(harvestRuns).orderBy(desc(harvestRuns.startedAt)).limit(60);
  console.log("started (UTC)     status   min  ok/total  failed skipped  new  closed expired  dup  dead/checked");
  for (const r of runs.slice(0, 14)) {
    const min = r.finishedAt ? ((r.finishedAt.getTime() - r.startedAt.getTime()) / 60_000).toFixed(1) : "-";
    console.log(
      `${r.startedAt.toISOString().slice(0, 16)}  ${r.status.padEnd(7)} ${min.padStart(4)}  ${`${r.companiesOk}/${r.companiesTotal}`.padStart(8)} ${String(r.companiesFailed).padStart(7)} ${String(r.companiesSkipped).padStart(7)} ${String(r.jobsNew).padStart(4)} ${String(r.jobsClosed).padStart(7)} ${String(r.jobsExpired).padStart(7)} ${String(r.duplicates).padStart(4)}  ${r.linksDead}/${r.linksChecked}`,
    );
  }

  const [j] = await db
    .select({
      active: sql<number>`count(*) filter (where is_active)::int`,
      duplicates: sql<number>`count(*) filter (where is_active and duplicate_of is not null)::int`,
      checked: sql<number>`count(*) filter (where is_active and link_status in ('ok', 'dead'))::int`,
      dead: sql<number>`count(*) filter (where is_active and link_status = 'dead')::int`,
      computed: sql<number>`count(*) filter (where is_active and required_years is not null)::int`,
      remote: sql<number>`count(*) filter (where is_active and is_remote)::int`,
      embedded: sql<number>`count(*) filter (where is_active and duplicate_of is null and embedding is not null)::int`,
      embeddedBge: sql<number>`count(*) filter (where is_active and duplicate_of is null and embedding_bge is not null)::int`,
    })
    .from(jobs);

  const sources = await db
    .select({
      source: jobs.source,
      active: sql<number>`count(*)::int`,
      remote: sql<number>`count(*) filter (where is_remote)::int`,
      escaped: sql<number>`count(*) filter (where description like '%&lt;%')::int`,
    })
    .from(jobs)
    .where(sql`is_active`)
    .groupBy(jobs.source)
    .orderBy(jobs.source);
  console.log("\nsource       active  remote  escaped markup");
  for (const s of sources) {
    console.log(`${s.source.padEnd(11)} ${String(s.active).padStart(7)} ${String(s.remote).padStart(7)} ${String(s.escaped).padStart(15)}`);
  }
  const [{ boards }] = await db
    .select({ boards: sql<number>`count(*) filter (where ats_status = 'found')::int` })
    .from(companies);
  console.log(`companies with a board ${boards}`);

  const mb = sql<string>`coalesce(round(sum(coalesce(pg_column_size(description), 0) + coalesce(pg_column_size(embedding), 0) + coalesce(pg_column_size(embedding_bge), 0)) / 1048576.0, 1), 0)`;
  const [closed] = await db
    .select({ rows: sql<number>`count(*)::int`, mb })
    .from(jobs)
    .where(sql`not is_active and (description is not null or embedding is not null or embedding_bge is not null)`);
  const [due] = await db.select({ rows: sql<number>`count(*)::int`, mb }).from(jobs).where(prunable(db, new Date()));
  console.log(`closed, with content   ${closed.rows} rows, ${closed.mb} MB`);
  console.log(`due to be emptied now  ${due.rows} rows, ${due.mb} MB`);

  const time = runMinutes(runs);
  const days = runs.map((r) => ({ startedAt: r.startedAt, finishedAt: r.finishedAt, status: r.status }));
  console.log(`\nactive jobs            ${j.active} (${j.remote} remote)`);
  console.log(`gates precomputed      ${pct(j.computed, j.active)}`);
  console.log(`embedded               ${pct(j.embedded, j.active - j.duplicates)}`);
  console.log(`embedded, bge-m3       ${pct(j.embeddedBge, j.active - j.duplicates)}`);
  console.log(`duplicates             ${j.duplicates} (${pct(j.duplicates, j.active)})`);
  console.log(`dead links, active     ${j.dead} of ${j.checked} with a result (${pct(j.dead, j.checked)})`);
  const sum = (k: "linksChecked" | "linksDead") => runs.reduce((n, r) => n + r[k], 0);
  console.log(
    `dead links, swept      ${sum("linksDead")} of ${sum("linksChecked")} unvouched links checked (${pct(sum("linksDead"), sum("linksChecked"))})`,
  );
  console.log(`run time, minutes      ${time ? `median ${time.median.toFixed(1)}, max ${time.max.toFixed(1)}` : "n/a"}`);
  console.log(`days in a row          ${consecutiveDays(days)}`);
  const rate = jobsPerDay(runs);
  console.log(
    `jobs per day           ${rate ? `${rate.added.toFixed(0)} new, ${rate.closed.toFixed(0)} closed or expired (over ${rate.days.toFixed(1)} days)` : "n/a"}`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
