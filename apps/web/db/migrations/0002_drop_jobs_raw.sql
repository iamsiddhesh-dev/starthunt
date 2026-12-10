-- Nothing has ever read jobs.raw (the full payload each job board returned),
-- and it held about 90 MB of the 500 MB free database. Dropping a column only
-- hides it: the space comes back after scripts/db-reclaim.ts rewrites the table.
ALTER TABLE "jobs" DROP COLUMN "raw";
