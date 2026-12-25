# 0001: Schema changes go through drizzle-kit migrations, from a production baseline

- **Status:** accepted, 2026-12-11
- **Where:** `packages/db/` (schema, migrations, config and the `db:*` scripts)

## Context

The schema was changed by hand-run scripts (`scripts/migrate-*.ts`) over the transaction pooler. The one drizzle migration in the repo described a database that no longer existed: 8 of 13 tables and 3072-dimension vectors. Nothing could rebuild production from the repo, and nothing stopped `schema.ts` and the database from drifting apart.

## Decision

1. **Baseline from production.** `db/schema.ts` was changed until `drizzle-kit pull` against production showed no differences. Then `0000_baseline.sql` was generated from it. Production never runs that file: `scripts/db-baseline.ts` (removed since, at commit `e65baf2`) recorded it as applied, in drizzle's own table (`drizzle.__drizzle_migrations`, outside `public`).
2. **Proof, not trust.** `scripts/db-fingerprint.ts` builds an empty Postgres (PGlite) from the migrations the live database has applied and compares the catalogs: tables, RLS flags, columns, constraints, indexes. It reported no differences before and after the first real migrations.
3. **Migrations run over the session pooler** (`DATABASE_URL_SESSION`, port 5432). On the transaction pooler (6543), `SET` does not last between statements and some DDL fails.
4. **CI keeps them honest.** `db:check` fails a pull request whose `schema.ts` has no matching migration. `tests/migrations.test.ts` runs every migration in PGlite and fails if any table in `public` has RLS off. The test database for every other test is built from the same migrations.
5. **Removing a column is two steps when live code uses it:** stop using it and deploy, then drop it. Space comes back only after `db:reclaim` rewrites the table.

## Why not the alternatives

- **`drizzle-kit push`:** it changes the database straight from `schema.ts`, with no reviewable SQL and no history. Fine for a scratch database, not for a live one with users.
- **Keep the hand-run scripts:** every script was written once and trusted. Nothing proved the database matched the code.
- **Prisma, Atlas or Flyway:** another tool alongside Drizzle, which the app already uses for its queries.
- **Run `0000` against production with `IF NOT EXISTS`:** it would skip every table and prove nothing about whether they match.

## Consequences

- A fresh project (or a test) can be built from the repo alone, `CREATE EXTENSION vector` included.
- Some names in production are Postgres defaults (`*_fkey`, `usage_counters_pkey`), so `schema.ts` names them explicitly.
- PGlite runs Postgres 18 while Supabase runs 17. The fingerprint ignores the NOT NULL constraints 18 lists in `pg_constraint`; nullability is compared on the columns instead.
