# Runbook: changing the database schema

Everything runs from `packages/db`. `DATABASE_URL_SESSION` (the session pooler, port 5432) goes in `apps/web/.env`, the one env file.

## Add a migration

1. Edit `src/schema.ts`. A new table must end in `.enableRLS()`, or `apps/web/tests/migrations.test.ts` fails.
2. `pnpm db:generate --name <what_it_does>` writes `migrations/NNNN_<name>.sql`. Read the SQL.
3. Data changes go in the same file, by hand, before any index that depends on them. Each statement ends with `--> statement-breakpoint`.
4. If the migration changes data, add a test to `tests/migrations.test.ts` that loads production-shaped rows first.
5. `pnpm test` and `pnpm db:check`.

## Apply it to production

1. `pnpm measure:db` and keep the output (the "before" numbers).
2. If it changes existing rows: `pnpm db:backup -- --out <folder outside the repo>`.
3. `pnpm db:fingerprint`: must say "no differences". If it doesn't, someone changed the database by hand. Stop and find out what.
4. `pnpm db:migrate`. All pending migrations run in one transaction: a failure rolls them all back.
5. `pnpm db:fingerprint` again, then `pnpm measure:db`.

## Order against deploys

- **Adding** a nullable column, table or index: migrate first, then deploy the code that uses it.
- **Removing** a column the live code reads or writes: deploy the code without it first, then migrate. Drizzle names every column it selects, so a column the code never mentions can be dropped at any time; check with a search for the column name.
- After dropping a large column, `pnpm db:reclaim` shows the sizes and refuses if the rewrite could take the database past 470 MB. `-- --apply` runs `VACUUM FULL`. The table is locked while it runs (68.5 s for `jobs` at 129 MB), so pick a quiet hour away from the embed workflow (00, 06, 12, 18 UTC).

## If something went wrong

- A migration that failed changed nothing.
- A migration that ran but was wrong: write a new migration that undoes it. Never edit one that production has applied; its hash is recorded.
- Data: the JSON from `db:backup` has the rows as they were.
