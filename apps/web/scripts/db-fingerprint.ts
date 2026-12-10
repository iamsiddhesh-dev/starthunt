// Compares the live database's schema with what the migration files build.
//
//   pnpm --filter web db:fingerprint
//
// Runs every migration in db/migrations on an empty in-memory Postgres
// (PGlite), fingerprints both (db/fingerprint.ts) and prints the differences.
// Exits 1 if there are any. Read-only on the live database.
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import postgres from "postgres";
import { diffFingerprints, fingerprint } from "../db/fingerprint";

const url = process.env.DATABASE_URL_SESSION ?? process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_SESSION or DATABASE_URL.");

async function main() {
  const live = postgres(url!, { prepare: false, max: 1 });
  const pg = new PGlite({ extensions: { vector } });
  try {
    await migrate(drizzle(pg), { migrationsFolder: path.resolve("db/migrations") });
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
