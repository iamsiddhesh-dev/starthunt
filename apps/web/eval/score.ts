// The three orderings the eval scores, and the scores themselves. No model call
// and no database: eval:ranking and the replay test both read it.

import {
  applyJdGates,
  layoutBatches,
  RELEVANT_GRADE,
  rerankAndSelect,
  resolveMatchOptions,
  scoreRanking,
  type BatchLayout,
  type Ranked,
  type RankingScore,
  type RerankResult,
} from "@starthunt/core";
import { matchProfileFor, type GoldenProfile, type Label, type Pool } from "./golden";

/** The model the pools were frozen with, and the one of runs that name none. */
export const DEFAULT_EMBEDDING = "cohere/embed-v4.0";

function scoreOf(job: Pool["jobs"][number], model: string): number {
  const score = job.vectorScores[model];
  if (score === undefined) throw new Error(`No ${model} score for job ${job.jobId}. See eval:pool-add.`);
  return score;
}

/** One saved live run: what was sent to the model, and what it answered. */
export interface Run {
  label: string;
  model: string;
  embedding?: string; // DEFAULT_EMBEDDING when missing
  layout?: BatchLayout; // contiguous when missing
  placeGates?: boolean; // false when missing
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
    .map((j) => ({ cand: j, vectorScore: scoreOf(j, model) }))
    .sort((a, b) => b.vectorScore - a.vectorScore);
}

/** The same, minus the jobs the JD gates drop: what the re-rank is handed.
 *  `place` adds the language, office and region gates. */
export function gated(profile: GoldenProfile, pool: Pool, model: string, place = true): Ranked[] {
  const { topK } = resolveMatchOptions(profile.resumeFacts.yearsOfExperience, {});
  return gateRanked(profile, byVector(pool, model), place).slice(0, topK);
}

/** The gates alone, on any ordered list. */
export function gateRanked<T extends Ranked>(profile: GoldenProfile, ranked: T[], place = true): T[] {
  const { yearsOfExperience, isCurrentStudent } = profile.resumeFacts;
  const { maxYears } = resolveMatchOptions(yearsOfExperience, {});
  const match = matchProfileFor(profile);
  const seeker = place
    ? { location: match.location, languages: match.languages ?? [], searchPref: profile.search.locationPref }
    : undefined;
  return applyJdGates(ranked, maxYears, isCurrentStudent, seeker).kept;
}

/** What a search would show for a saved run: the jobs over the bar, best first. */
export async function selectFromRun(profile: GoldenProfile, pool: Pool, run: Run) {
  const saved = run.profiles[profile.id];
  // A live run stopped by a rate limit has gaps until the same label is run again.
  if (layoutBatches(saved.ranked.length, run.layout).some((_, i) => !saved.batches[i])) {
    throw new Error(`Run ${run.label} is not finished (${profile.id}). Start it again with the same label.`);
  }
  const jobs = new Map(pool.jobs.map((j) => [j.jobId, j]));
  const ranked: Ranked[] = saved.ranked.map((id) => {
    const j = jobs.get(id);
    if (!j) throw new Error(`The run has a job the pool of ${profile.id} does not: ${id}`);
    return { cand: j, vectorScore: scoreOf(j, run.embedding ?? DEFAULT_EMBEDDING) };
  });
  return rerankAndSelect(
    matchProfileFor(profile),
    ranked,
    async (_prompt, batchIdx) => saved.batches[batchIdx],
    { ...resolveMatchOptions(profile.resumeFacts.yearsOfExperience, {}), layout: run.layout, concurrency: 1 },
  );
}

export interface Scored {
  profileId: string;
  score: RankingScore;
}

/** Other score cut-offs to try on saved runs. Each gives the lowest score shown.
 *  "70-else-60" is the rule searches used before 50: 70, or 60 when under 5 reach 70. */
export const CUTOFFS = {
  "70-else-60": (scores: number[]) => (scores.filter((s) => s >= 70).length < 5 ? 60 : 70),
  "60": () => 60,
  "50": () => 50,
  "40": () => 40,
  none: () => 0,
} satisfies Record<string, (scores: number[]) => number>;
export type Cutoff = keyof typeof CUTOFFS;

/** The job ids a run shows one candidate: what a search would, or under `cutoff`. */
async function shownFromRun(profile: GoldenProfile, pool: Pool, run: Run, cutoff?: Cutoff) {
  const { results, scored } = await selectFromRun(profile, pool, run);
  if (!cutoff) return results.map((m) => m.jobId);
  const min = CUTOFFS[cutoff](scored.map((m) => m.score));
  return scored.filter((m) => m.score >= min).map((m) => m.jobId);
}

export async function scoreRun(
  run: Run,
  profiles: GoldenProfile[],
  pools: Pool[],
  labels: Label[],
  cutoff?: Cutoff,
): Promise<Scored[]> {
  const out: Scored[] = [];
  for (const profile of profiles) {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const shown = await shownFromRun(profile, pool, run, cutoff);
    out.push({ profileId: profile.id, score: scoreRanking(shown, gradesFor(labels, profile.id)) });
  }
  return out;
}

/** One line of the cut-off table: means over every candidate of every run. */
export async function tryCutoff(cutoff: Cutoff, runs: Run[], profiles: GoldenProfile[], pools: Pool[], labels: Label[]) {
  const total = { precision: 0, ndcg: 0, recall: 0, shown: 0, good: 0, bad: 0 };
  for (const run of runs) {
    for (const profile of profiles) {
      const pool = pools.find((p) => p.profileId === profile.id)!;
      const grades = gradesFor(labels, profile.id);
      const shown = await shownFromRun(profile, pool, run, cutoff);
      const s = scoreRanking(shown, grades);
      total.precision += s.precision;
      total.ndcg += s.ndcg;
      total.recall += s.recall;
      total.shown += shown.length;
      total.good += shown.filter((id) => grades.get(id)! >= RELEVANT_GRADE).length;
      total.bad += shown.filter((id) => grades.get(id) === 0).length;
    }
  }
  const n = runs.length * profiles.length;
  for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] /= n;
  return total;
}

export function scoreVector(
  profiles: GoldenProfile[],
  pools: Pool[],
  labels: Label[],
  model: string,
  gates: "none" | "jd" | "jd+place",
): Scored[] {
  return profiles.map((profile) => {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const ranked = gates === "none" ? byVector(pool, model) : gated(profile, pool, model, gates === "jd+place");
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

/** How far two runs of the same jobs disagree: mean score gap per job, and how
 *  many of the first ten they share. */
export async function compareRuns(a: Run, b: Run, profiles: GoldenProfile[], pools: Pool[]) {
  const gaps: number[] = [];
  const overlaps: number[] = [];
  for (const profile of profiles) {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const [x, y] = [await selectFromRun(profile, pool, a), await selectFromRun(profile, pool, b)];
    const other = new Map(y.scored.map((m) => [m.jobId, m.score]));
    for (const m of x.scored) {
      const score = other.get(m.jobId);
      if (score !== undefined) gaps.push(Math.abs(m.score - score));
    }
    const top = new Set(y.scored.slice(0, 10).map((m) => m.jobId));
    overlaps.push(x.scored.slice(0, 10).filter((m) => top.has(m.jobId)).length);
  }
  const average = (v: number[]) => v.reduce((s, n) => s + n, 0) / v.length;
  return { jobs: gaps.length, scoreGap: average(gaps), top10Overlap: average(overlaps) };
}
