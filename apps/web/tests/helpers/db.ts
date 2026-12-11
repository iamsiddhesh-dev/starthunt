// An in-process Postgres for tests: real SQL, no server, and no way to reach the
// production database. Built by running the real migrations in packages/db/migrations,
// so the tests see exactly the schema production has, foreign keys and all.

import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../../../packages/db/migrations", import.meta.url));

/** A fresh PGlite with every migration applied. */
export async function createTestClient() {
  const client = new PGlite({ extensions: { vector } });
  await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_DIR });
  return client;
}

export async function createTestDb() {
  return drizzle(await createTestClient(), { schema });
}
