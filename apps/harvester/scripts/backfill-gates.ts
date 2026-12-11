// Run once after the dedupe migration: pnpm --filter harvester backfill:gates
import { createDb } from "@starthunt/db";
import { backfillGates } from "../src/backfill";

const db = createDb(process.env.DATABASE_URL!);

backfillGates(db, 500, console.log).then(
  (n) => {
    console.log(`done: ${n} rows`);
    process.exit(0);
  },
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
