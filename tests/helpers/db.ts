// An in-process Postgres for tests: real SQL, no server, and no way to reach the
// production database. Only the tables the tests touch, without foreign keys.
// Keep the columns in step with db/schema.ts.

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";

const DDL = `
  CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    auth_user_id uuid UNIQUE,
    email text,
    display_name text,
    avatar_url text,
    is_anonymous boolean NOT NULL DEFAULT true,
    last_seen_at timestamptz
  );
  CREATE TABLE applications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    job_id uuid,
    company_name text,
    role_title text,
    status text NOT NULL DEFAULT 'applied',
    applied_at timestamptz,
    next_followup_at timestamptz,
    notes text
  );
  CREATE TABLE usage_counters (
    user_id uuid NOT NULL,
    day date NOT NULL,
    action text NOT NULL,
    count integer NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day, action)
  );
  CREATE TABLE llm_cache (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    task text NOT NULL,
    prompt_hash text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (task, prompt_hash)
  );
`;

export async function createTestDb() {
  const client = new PGlite();
  await client.exec(DDL);
  return drizzle(client, { schema });
}
