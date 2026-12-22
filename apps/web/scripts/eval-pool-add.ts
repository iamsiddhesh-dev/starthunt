// Adds to the eval pools the jobs a search would send to the re-rank today, and
// scores every pooled job that has no score yet.
//
//   pnpm --filter web eval:pool-add -- --dry-run   reads only, writes nothing
//   pnpm --filter web eval:pool-add
//
// Jobs already pooled keep their score and their grade. Added jobs have
// no grade yet: draft them by eval/LABELING.md and check them in eval:review
// before reading any number, because an ungraded job counts as not relevant.

import { inArray, sql } from "drizzle-orm";
import { jobEmbeddingText, seniorityDefaults } from "@starthunt/core";
import { jobs } from "@/db/schema";
import { shortlistByVector } from "@/lib/agent/match";
import { db } from "@/lib/db";
import { embedTexts } from "@/lib/llm";
import { embeddingTextFor, loadPools, loadProfiles, writeGolden, type PoolJob } from "../eval/golden";
import { newToPool, reranked } from "../eval/pool-add";
import { DEFAULT_EMBEDDING } from "../eval/score";

const ROWS = 600;

const literal = (v: number[]) => sql`${`[${v.join(",")}]`}::vector`;

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return dot / Math.sqrt(aa * bb);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const profiles = loadProfiles();
  const pools = loadPools();
  const texts = profiles.map((p) => p.embeddingText ?? embeddingTextFor(p));
  const vectors = await embedTexts(texts, "query");

  for (const [i, profile] of profiles.entries()) {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const { dropSeniorTitles } = seniorityDefaults(profile.resumeFacts.yearsOfExperience);
    const rows = await shortlistByVector(
      { userId: "script", ...profile.search },
      dropSeniorTitles,
      profile.resumeFacts.location,
      vectors[i],
      ROWS,
    );
    const top = reranked(profile, rows);
    const added = newToPool(pool, top);
    console.log(`${profile.id}: ${added.length} of its top ${top.length} not pooled`);
    if (dryRun) continue;

    const all: PoolJob[] = [...pool.jobs, ...added.map((j) => ({ ...j, vectorScores: {} }))];
    // A frozen score stays, so the earlier numbers can be read again.
    const wanted = all.filter((j) => j.vectorScores[DEFAULT_EMBEDDING] === undefined);
    // The vectors a search ranks by, where the row still has them.
    const stored = wanted.length
      ? await db
          .select({
            jobId: jobs.id,
            score: sql<number | null>`1 - (${jobs.embedding} <=> ${literal(vectors[i])})`,
          })
          .from(jobs)
          .where(inArray(jobs.id, wanted.map((j) => j.jobId)))
      : [];
    const scores = new Map(stored.map((r) => [r.jobId, r.score]));
    // Closed and emptied since it was pooled: embed the frozen text instead.
    const gone = wanted.filter((j) => scores.get(j.jobId) == null);
    const fresh = gone.length ? await embedTexts(gone.map(jobEmbeddingText)) : [];
    for (const j of wanted) {
      const at = gone.indexOf(j);
      const score = at === -1 ? Number(scores.get(j.jobId)) : cosine(vectors[i], fresh[at]);
      j.vectorScores[DEFAULT_EMBEDDING] = Number(score.toFixed(6));
    }
    if (gone.length) console.log(`  ${gone.length} scored from the frozen text`);
    pool.jobs = all;
  }

  if (!dryRun) writeGolden("pools.json", pools);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
