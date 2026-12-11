// Compares the live database's schema with what the migration files build.
//
//   pnpm --filter @starthunt/db db:fingerprint
//
// Runs the migrations the live database has recorded as applied (the baseline
// alone, before any are recorded) on an empty in-memory Postgres (PGlite),
// fingerprints both (src/fingerprint.ts) and prints the differences. Exits 1 if
// there are any. Read-only on the live database.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import postgres from "postgres";
import { diffFingerprints, fingerprint } from "../src/fingerprint";

const url = process.env.DATABASE_URL_SESSION ?? process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_SESSION or DATABASE_URL.");

/** A copy of migrations/ holding only the first `n` entries of the journal. */
function firstMigrations(n: number): string {
  const src = path.resolve("migrations");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
  fs.mkdirSync(path.join(dir, "meta"));
  const journal = JSON.parse(fs.readFileSync(path.join(src, "meta/_journal.json"), "utf8"));
  const entries = journal.entries.slice(0, n);
  fs.writeFileSync(path.join(dir, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const e of entries) fs.copyFileSync(path.join(src, `${e.tag}.sql`), path.join(dir, `${e.tag}.sql`));
  return dir;
}

async function main() {
  const live = postgres(url!, { prepare: false, max: 1 });
  const pg = new PGlite({ extensions: { vector } });
  try {
    const [{ t }] = await live`select to_regclass('drizzle.__drizzle_migrations') as t`;
    const applied = t ? (await live`select count(*)::int as n from drizzle.__drizzle_migrations`)[0].n : 1;
    await migrate(drizzle(pg), { migrationsFolder: firstMigrations(applied) });
    console.log(`comparing live with the first ${applied} migration(s)${t ? "" : " (none recorded yet: baseline only)"}`);
    const a = await fingerprint((q) => live.unsafe(q) as unknown as Promise<Record<string, unknown>[]>);
    const b = await fingerprint(async (q) => (await pg.query<Record<string, unknown>>(q)).rows);
    const diff = diffFingerprints(a, b);
    const counts = Object.entries(a).map(([k, v]) => `${v.length} ${k}`).join(", ");
    console.log(`live: ${counts}`);
    if (diff.length === 0) {
      console.log("no differences: the migrations rebuild the live schema exactly");
    } else {
      console.log(`${diff.length} differences (- live only, + migrations only):`);
      for (const d of diff) console.log(d);
      process.exitCode = 1;
    }
  } finally {
    await live.end();
    await pg.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
