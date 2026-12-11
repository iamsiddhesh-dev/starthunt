// The three orderings the eval scores, and the scores themselves. No model call
// and no database: eval:ranking and the replay test both read it.

import {
  applyJdGates,
  rerankAndSelect,
  resolveMatchOptions,
  scoreRanking,
  type Ranked,
  type RankingScore,
  type RerankResult,
} from "@starthunt/core";
import { matchProfileFor, type GoldenProfile, type Label, type Pool } from "./golden";

/** One saved live run: what was sent to the model, and what it answered. */
export interface Run {
  label: string;
  model: string;
  createdAt: string;
  tokens: { input: number; output: number; calls: number };
  seconds: number; // time spent inside model calls, rate-limit pauses left out
  // By profile id: the job ids in the order they were handed to the re-rank, and
  // each batch's answer.
  profiles: Record<string, { ranked: string[]; batches: RerankResult[] }>;
}

export const gradesFor = (labels: Label[], profileId: string) =>
  new Map(labels.filter((l) => l.profileId === profileId).map((l) => [l.jobId, l.grade]));

/** The pool as the vector stage alone would order it. */
export function byVector(pool: Pool, model: string): Ranked[] {
  return pool.jobs
    .map((j) => ({ cand: j, vectorScore: j.vectorScores[model] }))
    .sort((a, b) => b.vectorScore - a.vectorScore);
}

/** The same, minus the jobs the JD gates drop: what the re-rank is handed. */
export function gated(profile: GoldenProfile, pool: Pool, model: string): Ranked[] {
  const { yearsOfExperience, isCurrentStudent } = profile.resumeFacts;
  const { maxYears, topK } = resolveMatchOptions(yearsOfExperience, {});
  return applyJdGates(byVector(pool, model), maxYears, isCurrentStudent).kept.slice(0, topK);
}

/** What a search would show for a saved run: the jobs over the bar, best first. */
export async function selectFromRun(profile: GoldenProfile, pool: Pool, saved: Run["profiles"][string]) {
  const jobs = new Map(pool.jobs.map((j) => [j.jobId, j]));
  const ranked: Ranked[] = saved.ranked.map((id) => {
    const j = jobs.get(id);
    if (!j) throw new Error(`The run has a job the pool of ${profile.id} does not: ${id}`);
    return { cand: j, vectorScore: Object.values(j.vectorScores)[0] };
  });
  return rerankAndSelect(
    matchProfileFor(profile),
    ranked,
    async (_prompt, batchIdx) => saved.batches[batchIdx],
    { ...resolveMatchOptions(profile.resumeFacts.yearsOfExperience, {}), concurrency: 1 },
  );
}

export interface Scored {
  profileId: string;
  score: RankingScore;
}

export async function scoreRun(run: Run, profiles: GoldenProfile[], pools: Pool[], labels: Label[]): Promise<Scored[]> {
  const out: Scored[] = [];
  for (const profile of profiles) {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const { results } = await selectFromRun(profile, pool, run.profiles[profile.id]);
    out.push({
      profileId: profile.id,
      score: scoreRanking(
        results.map((m) => m.jobId),
        gradesFor(labels, profile.id),
      ),
    });
  }
  return out;
}

export function scoreVector(
  profiles: GoldenProfile[],
  pools: Pool[],
  labels: Label[],
  model: string,
  withGates: boolean,
): Scored[] {
  return profiles.map((profile) => {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const ranked = withGates ? gated(profile, pool, model) : byVector(pool, model);
    return {
      profileId: profile.id,
      score: scoreRanking(
        ranked.map((r) => r.cand.jobId),
        gradesFor(labels, profile.id),
      ),
    };
  });
}

export const mean = (scored: Scored[], key: keyof RankingScore) =>
  scored.reduce((sum, s) => sum + s.score[key], 0) / scored.length;
