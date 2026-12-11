// The daily harvest (.github/workflows/harvest.yml):
//   1. companies   refresh the company list (YC, accelerators)
//   2. boards      pull each company's job board
//   3. himalayas   pull the remote-jobs feed
//   4. expire      retire rows nobody has listed for a while
//   5. links       check apply links no board vouched for in this run
//   6. dedupe      hide the feed's copy of a job already on a board
//   7. prune       erase the text and vector of jobs closed for two weeks
//
//   pnpm --filter harvester harvest
//   pnpm --filter harvester harvest -- --limit 50     only 50 companies
//   pnpm --filter harvester harvest -- --stage links  only one stage
//
// A partial run (--limit, --stage) is not recorded in harvest_runs, does not
// ping the heartbeat, and does not expire. It prunes only when asked by name.
//
// Env: HARVEST_MAX_PAGES (YC pages, 300), HARVEST_CONCURRENCY (16),
// HARVEST_HIMALAYAS_PAGES (20 jobs each, 25), BETTERSTACK_HEARTBEAT_URL,
// SENTRY_DSN, HARVEST_FORCE_FAIL=1 to test the alert.

import * as Sentry from "@sentry/node";
import { eq } from "drizzle-orm";
import { createDb } from "@starthunt/db";
import { harvestRuns } from "@starthunt/db/schema";
import { pingHeartbeat } from "./heartbeat";
import { withDbRetry } from "./retry";
import { acceleratorCompanies } from "./sources/accelerators";
import { fetchJobs } from "./sources/ats";
import { fetchHimalayas } from "./sources/himalayas";
import { checkLink } from "./soft404";
import { rateLimits } from "./sources/http";
import { resolveAts } from "./sources/resolve-ats";
import { fetchYcCompanies } from "./sources/yc";
import { harvestBoards } from "./stages/boards";
import { harvestCompanies, type Target } from "./stages/companies";
import { markDuplicates } from "./stages/dedupe";
import { expireStale } from "./stages/expire";
import { harvestHimalayas } from "./stages/himalayas";
import { sweepLinks } from "./stages/links";
import { pruneClosed } from "./stages/prune";
import { canExpire, runStatus, tooManyFailed } from "./status";

const STAGES = ["companies", "boards", "himalayas", "expire", "links", "dedupe", "prune"] as const;
type Stage = (typeof STAGES)[number];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const limit = arg("limit") ? Number(arg("limit")) : undefined;
const only = arg("stage") as Stage | undefined;
if (only && !STAGES.includes(only)) throw new Error(`--stage is one of ${STAGES.join(", ")}`);
const partialRun = limit !== undefined || only !== undefined;

if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN, environment: "harvester" });

const db = createDb(process.env.DATABASE_URL!);

async function main() {
  // Only full runs are recorded, so the run history measures one thing.
  const [run] = partialRun
    ? []
    : await withDbRetry(() =>
        db.insert(harvestRuns).values({ gitSha: process.env.GITHUB_SHA }).returning({ id: harvestRuns.id }),
      );
  const totals: Partial<typeof harvestRuns.$inferInsert> = {};
  const stageErrors: string[] = [];
  let sourceErrors: string[] = [];
  let failed = 0;
  let attempted = 0;

  const stage = async (name: Stage, fn: () => Promise<void>) => {
    // The boards need the company list, so it runs for them too.
    if (only && only !== name && !(name === "companies" && only === "boards")) return;
    console.log(`\n=== ${name} ===`);
    const t = Date.now();
    try {
      await fn();
    } catch (err) {
      stageErrors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      console.error(`  ${name} failed:`, err);
      Sentry.captureException(err);
    }
    console.log(`  (${((Date.now() - t) / 1000).toFixed(0)} s)`);
  };

  let targets: Target[] = [];
  await stage("companies", async () => {
    if (process.env.HARVEST_FORCE_FAIL) throw new Error("forced by HARVEST_FORCE_FAIL");
    const maxPages = Number(process.env.HARVEST_MAX_PAGES ?? 300);
    const got = await harvestCompanies(db, [
      { name: "yc", load: async () => (await fetchYcCompanies({ maxPages })).filter((c) => c.website) },
      { name: "accelerators", load: async () => acceleratorCompanies() },
    ]);
    targets = got.targets;
    sourceErrors = got.sourceErrors;
    console.log(`  ${got.added} new companies, ${targets.length} to harvest`);
  });

  await stage("boards", async () => {
    const s = await harvestBoards(db, targets.slice(0, limit), { resolve: resolveAts, fetch: fetchJobs, check: checkLink }, {
      concurrency: Number(process.env.HARVEST_CONCURRENCY ?? 16),
    });
    console.log(`  ${s.ok} ok, ${s.failed} failed, ${s.skipped} skipped (no board, checked lately)`);
    console.log(`  ${s.seen} jobs seen, ${s.inserted} new, ${s.closed} closed`);
    console.log(`  ${rateLimits.hit} requests were rate limited`);
    failed = s.failed;
    attempted = s.total - s.skipped;
    Object.assign(totals, {
      companiesTotal: s.total,
      companiesOk: s.ok,
      companiesFailed: s.failed,
      companiesSkipped: s.skipped,
      jobsSeen: s.seen,
      jobsNew: s.inserted,
      jobsClosed: s.closed,
    });
  });

  await stage("himalayas", async () => {
    const s = await harvestHimalayas(db, await fetchHimalayas(Number(process.env.HARVEST_HIMALAYAS_PAGES ?? 25)));
    console.log(`  ${s.seen} jobs seen, ${s.inserted} new, ${s.failed} failed`);
    totals.jobsSeen = (totals.jobsSeen ?? 0) + s.seen;
    totals.jobsNew = (totals.jobsNew ?? 0) + s.inserted;
  });

  await stage("expire", async () => {
    // After an outage everything looks unseen, which is not the jobs' doing.
    if (partialRun || !canExpire(failed, attempted)) {
      console.log("  not run");
      return;
    }
    totals.jobsExpired = await expireStale(db);
    console.log(`  ${totals.jobsExpired} expired`);
  });

  await stage("links", async () => {
    const s = await sweepLinks(db);
    totals.linksChecked = s.checked;
    totals.linksDead = s.dead;
    console.log(`  ${s.checked} checked, ${s.dead} dead`);
  });

  await stage("dedupe", async () => {
    totals.duplicates = await markDuplicates(db);
    console.log(`  ${totals.duplicates} duplicates hidden`);
  });

  await stage("prune", async () => {
    if (limit !== undefined || tooManyFailed(failed, attempted)) {
      console.log("  not run");
      return;
    }
    console.log(`  ${await pruneClosed(db)} closed jobs emptied`);
  });

  const status = runStatus({
    stageErrors: stageErrors.length,
    sourceErrors: sourceErrors.length,
    failed,
    attempted,
  });
  const error = [...stageErrors, ...sourceErrors].join("; ").slice(0, 1000) || null;
  if (run) {
    await withDbRetry(() =>
      db
        .update(harvestRuns)
        .set({ ...totals, status, error, finishedAt: new Date() })
        .where(eq(harvestRuns.id, run.id)),
    );
  }
  console.log(`\n=== ${status} ===`);
  if (error) console.log(error);
  return status;
}

async function finish(ok: boolean) {
  if (!partialRun) await pingHeartbeat(process.env.BETTERSTACK_HEARTBEAT_URL, ok);
  await Sentry.flush(5000);
  process.exit(ok ? 0 : 1);
}

main().then(
  (status) => finish(status !== "failed"),
  (err) => {
    console.error("HARVEST FAILED", err);
    Sentry.captureException(err);
    return finish(false);
  },
);
