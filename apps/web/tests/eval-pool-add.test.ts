import { describe, expect, it } from "vitest";
import type { Ranked } from "@starthunt/core";
import { loadProfiles, type Pool } from "@/eval/golden";
import { newToPool, reranked } from "@/eval/pool-add";
import { byVector } from "@/eval/score";

const profile = loadProfiles()[0];

const cand = (jobId: string, title = jobId) => ({
  jobId,
  title,
  companyName: "Acme",
  description: "Build web apps.",
  location: "Remote",
  isRemote: true,
  salaryMin: null,
  salaryMax: null,
  applyUrl: null,
  source: "ashby",
  teamSize: null,
  ycBatch: null,
});

const pooled = (jobId: string, title = jobId) => ({ ...cand(jobId, title), rank: 1, vectorScores: { a: 0.5 } });

describe("pool additions", () => {
  it("takes each opening once, closest first, and no more than a search re-ranks", () => {
    const rows: Ranked[] = [
      { cand: cand("1", "Engineer"), vectorScore: 0.9 },
      { cand: cand("2", "engineer "), vectorScore: 0.8 },
      ...Array.from({ length: 40 }, (_, i) => ({ cand: cand(`j${i}`), vectorScore: 0.7 })),
    ];
    rows[1].cand.title = "ENGINEER";
    const got = reranked(profile, rows);
    expect(got.slice(0, 2).map((j) => [j.jobId, j.rank])).toEqual([
      ["1", 1],
      ["j0", 3],
    ]);
    expect(got).toHaveLength(24);
  });

  it("adds only what the pool lacks, by id and by opening", () => {
    const pool: Pool = { profileId: profile.id, jobs: [pooled("1", "Engineer"), pooled("2")] };
    const found = [
      { ...cand("2"), rank: 1 },
      { ...cand("3", "engineer"), rank: 2 },
      { ...cand("4"), rank: 3 },
      { ...cand("4"), rank: 5 },
    ];
    expect(newToPool(pool, found).map((j) => j.jobId)).toEqual(["4"]);
  });

  it("refuses to order a pool by a model that has not scored every job", () => {
    const pool: Pool = { profileId: profile.id, jobs: [pooled("1")] };
    expect(() => byVector(pool, "b")).toThrow("No b score for job 1");
  });
});
