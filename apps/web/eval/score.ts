// The three orderings the eval scores, and the scores themselves. No model call
// and no database: eval:ranking and the replay test both read it.

import {
  applyJdGates,
  layoutBatches,
  rerankAndSelect,
  resolveMatchOptions,
  scoreRanking,
  type BatchLayout,
  type Ranked,
  type RankingScore,
  type RerankResult,
} from "@starthunt/core";
import { matchProfileFor, type GoldenProfile, type Label, type Pool } from "./golden";

/** One saved live run: what was sent to the model, and what it answered. */
export interface Run {
  label: string;
  model: string;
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
    .map((j) => ({ cand: j, vectorScore: j.vectorScores[model] }))
    .sort((a, b) => b.vectorScore - a.vectorScore);
}

/** The same, minus the jobs the JD gates drop: what the re-rank is handed.
 *  `place` adds the language, office and region gates. */
export function gated(profile: GoldenProfile, pool: Pool, model: string, place = true): Ranked[] {
  const { yearsOfExperience, isCurrentStudent } = profile.resumeFacts;
  const { maxYears, topK } = resolveMatchOptions(yearsOfExperience, {});
  const match = matchProfileFor(profile);
  const seeker = place
    ? { location: match.location, languages: match.languages ?? [], searchPref: profile.search.locationPref }
    : undefined;
  return applyJdGates(byVector(pool, model), maxYears, isCurrentStudent, seeker).kept.slice(0, topK);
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
    return { cand: j, vectorScore: Object.values(j.vectorScores)[0] };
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

export async function scoreRun(run: Run, profiles: GoldenProfile[], pools: Pool[], labels: Label[]): Promise<Scored[]> {
  const out: Scored[] = [];
  for (const profile of profiles) {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const { results } = await selectFromRun(profile, pool, run);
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
