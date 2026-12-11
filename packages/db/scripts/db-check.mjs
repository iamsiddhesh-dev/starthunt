// Fails when src/schema.ts and migrations/ disagree. Runs in CI and needs no
// database: drizzle-kit compares schema.ts with the last migration's snapshot.
//
//   pnpm --filter @starthunt/db db:check
//
// 1. `drizzle-kit check`: the migration files and snapshots are consistent.
// 2. `drizzle-kit generate`: if schema.ts changed without a migration, this
//    writes a new one. Any new or changed file under migrations/ is a fail.
import { execFileSync } from "node:child_process";

const kit = ["node_modules/drizzle-kit/bin.cjs"];
const run = (args) => execFileSync("node", [...kit, ...args], { stdio: "inherit" });

run(["check"]);
run(["generate", "--name", "uncommitted_schema_change"]);

const changed = execFileSync("git", ["status", "--porcelain", "--", "migrations"], { encoding: "utf8" }).trim();
if (changed) {
  console.error(
    "\nsrc/schema.ts has changes with no migration. Run `pnpm --filter @starthunt/db db:generate`, " +
      "review the SQL, and commit it:\n" +
      changed,
  );
  process.exit(1);
}
console.log("schema.ts and the migrations agree.");
