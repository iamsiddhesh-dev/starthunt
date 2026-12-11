// One-off: tells drizzle-kit that the production database already has the
// baseline schema (migrations/0000_baseline.sql), so `db:migrate` starts
// from the next migration instead of trying to create tables that exist.
//
//   pnpm --filter @starthunt/db db:baseline            # shows what it would do
//   pnpm --filter @starthunt/db db:baseline -- --apply # records it
//
// Before migrations were tracked, schema changes were hand-run scripts. Run
// `db:fingerprint` first: it must report no differences, or the baseline does
// not describe this database and recording it would be a lie.
//
// It refuses to touch a migrations table that already has rows.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const apply = process.argv.includes("--apply");
const url = process.env.DATABASE_URL_SESSION;
if (!url) throw new Error("Set DATABASE_URL_SESSION (the session pooler, port 5432).");

const dir = path.resolve("migrations");
const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8"));
const first = journal.entries[0];
if (first?.tag !== "0000_baseline") throw new Error(`First migration is ${first?.tag}, expected 0000_baseline.`);
// The same hash drizzle-orm's readMigrationFiles computes. The migrator only
// compares created_at, but a matching hash keeps the table honest.
const hash = crypto
  .createHash("sha256")
  .update(fs.readFileSync(path.join(dir, `${first.tag}.sql`)).toString())
  .digest("hex");

const sql = postgres(url, { prepare: false, max: 1 });

async function main() {
  const [{ t }] = await sql`select to_regclass('drizzle.__drizzle_migrations') as t`;
  if (t) {
    const rows = await sql`select id, hash, created_at from drizzle.__drizzle_migrations order by id`;
    if (rows.length > 0) {
      console.log("migrations table already has rows; nothing to do:");
      for (const r of rows) console.log(`  ${r.id} ${r.hash.slice(0, 12)}… ${r.created_at}`);
      return;
    }
  }
  console.log(`baseline: ${first.tag}, created_at ${first.when}, hash ${hash.slice(0, 12)}…`);
  if (!apply) {
    console.log("dry run. Pass --apply to record it.");
    return;
  }
  await sql.begin(async (tx) => {
    await tx`create schema if not exists drizzle`;
    // Exactly the table drizzle-orm's migrator creates (pg-core/dialect.js).
    await tx`create table if not exists drizzle.__drizzle_migrations (
      id serial primary key, hash text not null, created_at bigint)`;
    await tx`insert into drizzle.__drizzle_migrations (hash, created_at) values (${hash}, ${first.when})`;
  });
  console.log("recorded. `db:migrate` should now report nothing to apply.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
