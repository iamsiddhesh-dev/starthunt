import { drizzle } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";

export { schema };

/** A Drizzle client over `url`. */
export function createDb(url: string, options: { max?: number } = {}) {
  // Supabase's transaction pooler (port 6543) does not support session-level
  // prepared statements, since each transaction can land on a different
  // backend connection. Must disable them here or queries fail intermittently.
  const client = postgres(url, { prepare: false, ...options });
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof createDb>;

/** Any Drizzle Postgres client with our schema: the app's, or PGlite in tests. */
export type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema>;
