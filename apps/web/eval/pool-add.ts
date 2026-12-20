// Which jobs eval:pool-add puts into a pool. No model call and no database.
//
// A pool frozen with one embedding model holds only the jobs that model ranked
// high. A second model is scored on the same pools, so its own best jobs have to
// be added and graded first, or each one it finds would count as a miss.

import { resolveMatchOptions, type Ranked } from "@starthunt/core";
import { openingKey, type GoldenProfile, type Pool, type PoolJob } from "./golden";
import { gateRanked } from "./score";

export type Found = Omit<PoolJob, "vectorScores">;

/** From a vector shortlist, closest first, the jobs a search would re-rank. */
export function reranked(profile: GoldenProfile, rows: Ranked[]): Found[] {
  const seen = new Set<string>();
  const unique = rows
    .map((r, at) => ({ ...r, rank: at + 1 }))
    .filter((r) => {
      const key = openingKey(r.cand);
      return seen.has(key) ? false : (seen.add(key), true);
    });
  const { topK } = resolveMatchOptions(profile.resumeFacts.yearsOfExperience, {});
  return gateRanked(profile, unique)
    .slice(0, topK)
    .map((r) => ({ ...r.cand, rank: r.rank }));
}

/** The found jobs the pool does not hold, under this id or as the same opening. */
export function newToPool(pool: Pool, found: Found[]): Found[] {
  const ids = new Set(pool.jobs.map((j) => j.jobId));
  const openings = new Set(pool.jobs.map(openingKey));
  return found.filter((j) => {
    if (ids.has(j.jobId) || openings.has(openingKey(j))) return false;
    ids.add(j.jobId);
    openings.add(openingKey(j));
    return true;
  });
}
