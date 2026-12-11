// Read-only health and size report for the database. Every number about the
// database in docs/NUMBERS.md comes from this script.
//
//   pnpm --filter @starthunt/db measure:db
//
// Connects with DATABASE_URL_SESSION when set, else DATABASE_URL. Writes nothing.
import postgres from "postgres";
import { normalizeWebsiteSql } from "@starthunt/core";

const url = process.env.DATABASE_URL_SESSION ?? process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_SESSION or DATABASE_URL.");
const sql = postgres(url, { prepare: false, max: 1 });

const mb = (bytes: number | string) => (Number(bytes) / 1024 / 1024).toFixed(1);

async function main() {
  const [{ size }] = await sql`select pg_database_size(current_database()) as size`;
  console.log(`database size: ${mb(size)} MB`);

  const tables = await sql`
    select c.relname as name,
           pg_total_relation_size(c.oid) as total,
           pg_relation_size(c.oid) as heap,
           coalesce(pg_total_relation_size(nullif(c.reltoastrelid, 0)), 0) as toast,
           pg_indexes_size(c.oid) as indexes,
           c.relrowsecurity as rls
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
     order by pg_total_relation_size(c.oid) desc`;
  console.log("\ntable                 total MB   heap   toast  indexes  rls");
  for (const t of tables) {
    console.log(
      `${t.name.padEnd(20)} ${mb(t.total).padStart(8)} ${mb(t.heap).padStart(6)} ${mb(t.toast).padStart(7)} ${mb(t.indexes).padStart(8)}  ${t.rls ? "on" : "OFF"}`,
    );
  }

  const [hasRaw] = await sql`
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'jobs' and column_name = 'raw'`;
  if (hasRaw) {
    const [{ bytes }] = await sql`select coalesce(sum(pg_column_size(raw)), 0) as bytes from jobs`;
    console.log(`\njobs.raw stored size: ${mb(bytes)} MB`);
  } else {
    console.log("\njobs.raw: column dropped");
  }

  const [jobs] = await sql`
    select count(*)::int as total,
           count(*) filter (where is_active)::int as active,
           count(*) filter (where embedding is not null)::int as embedded
      from jobs`;
  console.log(`jobs: ${jobs.total} rows, ${jobs.active} active, ${jobs.embedded} embedded`);

  const old = await sql`
    select source, count(*)::int as n, min(posted_at) as min, max(posted_at) as max
      from jobs where posted_at < '1971-01-01' group by source`;
  const oldTotal = old.reduce((s, r) => s + r.n, 0);
  console.log(`jobs dated before 1971: ${oldTotal}`);
  for (const r of old) console.log(`  ${r.source}: ${r.n} (${r.min?.toISOString()} .. ${r.max?.toISOString()})`);

  const [mig] = await sql`select to_regclass('drizzle.__drizzle_migrations') as t`;
  if (mig.t) {
    const [{ n }] = await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
    console.log(`migrations applied: ${n}`);
  } else {
    console.log("migrations applied: no migrations table");
  }

  const [dupRaw] = await sql`
    select count(*)::int as groups, coalesce(sum(n - 1), 0)::int as extra
      from (select count(*) as n from companies where website is not null
             group by website having count(*) > 1) d`;
  const [dupNorm] = await sql.unsafe(`
    select count(*)::int as groups, coalesce(sum(n - 1), 0)::int as extra
      from (select count(*) as n from companies where website is not null
             group by ${normalizeWebsiteSql("website")} having count(*) > 1) d`);
  const [notNorm] = await sql.unsafe(`
    select count(*)::int as n from companies
     where website is distinct from ${normalizeWebsiteSql("website")}`);
  console.log(
    `company websites: ${dupRaw.groups} duplicate groups as stored (${dupRaw.extra} extra rows), ` +
      `${dupNorm.groups} after normalizing (${dupNorm.extra} extra rows); ${notNorm.n} rows not yet normalized`,
  );

  const noRls = tables.filter((t) => !t.rls).map((t) => t.name);
  console.log(`public tables with RLS off: ${noRls.length}${noRls.length ? ` (${noRls.join(", ")})` : ""}`);

  const invalid = await sql`
    select c.relname from pg_index i join pg_class c on c.oid = i.indexrelid where not i.indisvalid`;
  console.log(`invalid indexes: ${invalid.length}${invalid.length ? ` (${invalid.map((r) => r.relname).join(", ")})` : ""}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
