// Gives the space of dropped columns and dead rows in `jobs` back to the
// database, with VACUUM FULL.
//
//   pnpm --filter @starthunt/db db:reclaim            # sizes and the safety check only
//   pnpm --filter @starthunt/db db:reclaim -- --apply # runs it
//
// Why it is needed: DROP COLUMN only marks a column as gone. Its bytes stay in
// the table until the table is rewritten, and plain VACUUM only marks space as
// reusable inside the table; it does not shrink it. VACUUM FULL writes a fresh
// copy of the table and deletes the old one.
//
// The cost: while it runs, `jobs` is locked, so searches wait. Run it at a
// quiet hour. It also needs room for the new copy next to the old one, and
// Supabase's free plan turns the database read-only past 500 MB, so it
// refuses to start if the current size plus the new copy could pass 470 MB.
import postgres from "postgres";

const LIMIT_MB = 470;
const apply = process.argv.includes("--apply");
const url = process.env.DATABASE_URL_SESSION;
if (!url) throw new Error("Set DATABASE_URL_SESSION: VACUUM FULL needs the session pooler.");

const sql = postgres(url, { prepare: false, max: 1 });
const mb = (b: unknown) => Number(b) / 1024 / 1024;

// The new copy holds only the live columns of live rows. They are summed one by
// one: a whole-row value (`pg_column_size(j.*)`) is built from the stored row,
// which still carries the bytes of dropped columns, so it would count `raw`.
// Plus 32 bytes a row for the row header and line pointer, plus the indexes.
async function sizes() {
  const cols = await sql`
    select attname from pg_attribute
     where attrelid = 'jobs'::regclass and attnum > 0 and not attisdropped`;
  // Column names come from the catalog, not from input, so quoting them is enough.
  const perRow = cols.map((c) => `coalesce(pg_column_size("${c.attname}"), 0)`).join(" + ");
  const [r] = await sql.unsafe(`
    select pg_database_size(current_database()) as db,
           pg_total_relation_size('jobs') as jobs,
           (select coalesce(sum(${perRow} + 32), 0) from jobs) as live_rows,
           pg_indexes_size('jobs') as idx`);
  return { db: mb(r.db), jobs: mb(r.jobs), estimate: mb(r.live_rows) + mb(r.idx) };
}

async function main() {
  const before = await sizes();
  console.log(
    `database ${before.db.toFixed(1)} MB, jobs ${before.jobs.toFixed(1)} MB, ` +
      `estimated jobs after rewrite ${before.estimate.toFixed(1)} MB`,
  );
  const peak = before.db + before.estimate;
  if (peak > LIMIT_MB) {
    throw new Error(`Peak during the rewrite could reach ${peak.toFixed(0)} MB, over ${LIMIT_MB}. Not running.`);
  }
  console.log(`peak during the rewrite at most ~${peak.toFixed(0)} MB (limit ${LIMIT_MB})`);
  if (!apply) {
    console.log("dry run. Pass --apply to run VACUUM FULL jobs.");
    return;
  }

  // Give up rather than queue if another query holds the table: a VACUUM FULL
  // waiting for its lock blocks every search that arrives behind it.
  await sql`set lock_timeout = '5s'`;
  await sql`set statement_timeout = '15min'`;
  const t0 = Date.now();
  await sql`vacuum (full, analyze) jobs`;
  const seconds = (Date.now() - t0) / 1000;

  const after = await sizes();
  console.log(
    `done in ${seconds.toFixed(1)} s. database ${before.db.toFixed(1)} → ${after.db.toFixed(1)} MB, ` +
      `jobs ${before.jobs.toFixed(1)} → ${after.jobs.toFixed(1)} MB`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
