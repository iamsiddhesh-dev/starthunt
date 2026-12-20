// Adds to the eval pools the jobs each embedding model would send to the
// re-rank today, and scores every pooled job with both models.
//
//   pnpm --filter web eval:pool-add -- --dry-run   reads only, writes nothing
//   pnpm --filter web eval:pool-add
//
// Jobs already pooled keep their Cohere score and their grade. Added jobs have
// no grade yet: draft them by eval/LABELING.md and check them in eval:review
// before reading any number, because an ungraded job counts as not relevant.

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { jobEmbeddingText, seniorityDefaults } from "@starthunt/core";
import { jobs } from "@/db/schema";
import { shortlistByVector, type VectorColumn } from "@/lib/agent/match";
import { db } from "@/lib/db";
import { embedTexts } from "@/lib/llm";
import { BGE_MODEL_ID, embedBge } from "@/lib/llm/embeddings";
import { embeddingTextFor, loadPools, loadProfiles, writeGolden, type PoolJob } from "../eval/golden";
import { newToPool, reranked, type Found } from "../eval/pool-add";
import { DEFAULT_EMBEDDING } from "../eval/score";

// Below this share of jobs with a bge-m3 vector, its shortlist is not the one it
// would give with all of them.
const MIN_COVERAGE = 0.99;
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

async function bgeCoverage(): Promise<number> {
  const [row] = await db
    .select({
      all: sql<number>`count(*)::int`,
      bge: sql<number>`count(${jobs.embeddingBge})::int`,
    })
    .from(jobs)
    .where(and(eq(jobs.isActive, true), isNull(jobs.duplicateOf)));
  return row.bge / row.all;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const coverage = await bgeCoverage();
  if (coverage < MIN_COVERAGE) {
    throw new Error(`Only ${(coverage * 100).toFixed(1)}% of jobs have a bge-m3 vector. Wait for the backfill.`);
  }

  const profiles = loadProfiles();
  const pools = loadPools();
  const texts = profiles.map((p) => p.embeddingText ?? embeddingTextFor(p));
  const cohere = await embedTexts(texts, "query");
  const bge = (await embedBge(texts)).vectors;

  for (const [i, profile] of profiles.entries()) {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const { dropSeniorTitles } = seniorityDefaults(profile.resumeFacts.yearsOfExperience);
    const models: { id: string; column: VectorColumn; vector: number[] }[] = [
      { id: DEFAULT_EMBEDDING, column: jobs.embedding, vector: cohere[i] },
      { id: BGE_MODEL_ID, column: jobs.embeddingBge, vector: bge[i] },
    ];

    const found: Found[] = [];
    const counts: string[] = [];
    for (const m of models) {
      const rows = await shortlistByVector(
        { userId: "script", ...profile.search },
        dropSeniorTitles,
        profile.resumeFacts.location,
        m.vector,
        ROWS,
        undefined,
        m.column,
      );
      const top = reranked(profile, rows);
      counts.push(`${m.id}: ${newToPool(pool, top).length} of its top ${top.length} not pooled`);
      found.push(...top);
    }
    const added = newToPool(pool, found);
    console.log(`${profile.id}: ${counts.join("; ")}; ${added.length} to add`);
    if (dryRun) continue;

    const all: PoolJob[] = [...pool.jobs, ...added.map((j) => ({ ...j, vectorScores: {} }))];
    // The vectors a search ranks by, where the row still has them.
    const stored = await db
      .select({
        jobId: jobs.id,
        cohere: sql<number | null>`1 - (${jobs.embedding} <=> ${literal(cohere[i])})`,
        bge: sql<number | null>`1 - (${jobs.embeddingBge} <=> ${literal(bge[i])})`,
      })
      .from(jobs)
      .where(inArray(jobs.id, all.map((j) => j.jobId)));
    const scores = new Map(stored.map((r) => [r.jobId, r]));

    for (const m of models) {
      const key = m.id === BGE_MODEL_ID ? "bge" : "cohere";
      // A frozen Cohere score stays, so the earlier numbers can be read again.
      const wanted = all.filter((j) => m.id === BGE_MODEL_ID || j.vectorScores[m.id] === undefined);
      // Closed and emptied since it was pooled: embed the frozen text instead.
      const gone = wanted.filter((j) => scores.get(j.jobId)?.[key] == null);
      const fresh = gone.length
        ? m.id === BGE_MODEL_ID
          ? (await embedBge(gone.map(jobEmbeddingText))).vectors
          : await embedTexts(gone.map(jobEmbeddingText))
        : [];
      for (const j of wanted) {
        const at = gone.indexOf(j);
        const score = at === -1 ? Number(scores.get(j.jobId)![key]) : cosine(m.vector, fresh[at]);
        j.vectorScores[m.id] = Number(score.toFixed(6));
      }
      if (gone.length) console.log(`  ${m.id}: ${gone.length} scored from the frozen text`);
    }
    pool.jobs = all;
  }

  if (!dryRun) writeGolden("pools.json", pools);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
