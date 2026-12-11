import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  JOB_DESC_CHARS,
  RERANK_BATCH_SIZE,
  chunk,
  layoutBatches,
  mapBatchScores,
  rerankAndSelect,
  rerankPrompt,
  rerankSchema,
  selectByThreshold,
  type Candidate,
  type MatchProfile,
  type RankedMatch,
  type Ranked,
  type RerankResult,
} from "../src";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const { profile, jobs } = JSON.parse(fixture("rerank-input.json")) as { profile: MatchProfile; jobs: Candidate[] };
const ranked: Ranked[] = jobs.map((cand) => ({ cand, vectorScore: 0 }));

describe("rerankPrompt", () => {
  it("is byte-identical to the prompt captured before the code moved here", () => {
    // Captured from apps/web/lib/agent/match.ts on main at 1715dd6.
    expect(rerankPrompt(profile, ranked)).toBe(fixture("rerank-prompt.golden.txt").replace(/\r\n/g, "\n"));
  });

  it("keeps the shared instructions first, so every user's prompt starts the same", () => {
    const other = rerankPrompt({ ...profile, name: "Someone Else", skills: [] }, ranked);
    const mine = rerankPrompt(profile, ranked);
    const cut = mine.indexOf("\nCANDIDATE\n");
    expect(other.slice(0, cut)).toBe(mine.slice(0, cut));
  });

  it("says so when there is no experience, location or seniority", () => {
    const bare = { ...profile, experience: [], projects: [], location: null, seniority: null, name: null, skills: [] };
    const prompt = rerankPrompt(bare, ranked);
    expect(prompt).toContain("Name: unknown");
    expect(prompt).toContain("Based in: not specified");
    expect(prompt).toContain("this candidate has no professional experience yet");
    expect(prompt).toContain("Skills: n/a");
  });

  it("cuts each job description and fills in missing fields", () => {
    const long: Candidate = {
      ...jobs[0],
      description: "x".repeat(JOB_DESC_CHARS + 100),
      location: null,
      isRemote: true,
      teamSize: null,
      ycBatch: null,
      salaryMin: 100,
      salaryMax: null,
    };
    const prompt = rerankPrompt(profile, [
      { cand: long, vectorScore: 0 },
      { cand: { ...long, description: null }, vectorScore: 0 },
    ]);
    expect(prompt).toContain("x".repeat(JOB_DESC_CHARS));
    expect(prompt).not.toContain("x".repeat(JOB_DESC_CHARS + 1));
    expect(prompt).toContain("location: n/a (remote) | team: ? | batch: n/a");
    expect(prompt).toContain("salary: 100–?");
    expect(prompt).toContain("(no description)");
  });
});

describe("rerankSchema", () => {
  it("rejects a score above 100", () => {
    const match = {
      jobIndex: 1,
      score: 101,
      leadProof: "a",
      leadProofType: "project",
      standoutProject: null,
      gaps: [],
      rationale: "b",
      hiringSignal: "verified",
    };
    expect(rerankSchema.safeParse({ matches: [match] }).success).toBe(false);
  });
});

describe("chunk", () => {
  it("splits into batches, the last one short", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 8)).toEqual([]);
  });
});

const answer = (jobIndex: number, score: number): RerankResult["matches"][number] => ({
  jobIndex,
  score,
  leadProof: "p",
  leadProofType: "project",
  standoutProject: null,
  gaps: [],
  rationale: "r",
  hiringSignal: "verified",
});

describe("mapBatchScores", () => {
  const many: Ranked[] = Array.from({ length: RERANK_BATCH_SIZE + 2 }, (_, i) => ({
    cand: { ...jobs[0], jobId: `job-${i}` },
    vectorScore: i,
  }));
  const batches = layoutBatches(many.length);

  it("deals ranks round-robin when interleaved, with the same number of calls", () => {
    expect(layoutBatches(7, "interleaved", 3)).toEqual([
      [0, 3, 6],
      [1, 4],
      [2, 5],
    ]);
    expect(layoutBatches(24, "interleaved")).toHaveLength(layoutBatches(24).length);
    expect(layoutBatches(0, "interleaved")).toEqual([]);
  });

  it("offsets each batch's indices and returns best first", () => {
    const out = mapBatchScores(batches, [{ matches: [answer(2, 50)] }, { matches: [answer(1, 90)] }], many);
    expect(out.map((m) => [m.jobId, m.score, m.vectorScore])).toEqual([
      [`job-${RERANK_BATCH_SIZE}`, 90, RERANK_BATCH_SIZE],
      ["job-1", 50, 1],
    ]);
    expect(out[0].company).toBe(jobs[0].companyName);
  });

  it("drops indices the model made up, and repeats", () => {
    const out = mapBatchScores(
      batches,
      [{ matches: [answer(0, 80), answer(9, 80), answer(1, 70), answer(1, 99)] }, { matches: [answer(3, 80)] }],
      many,
    );
    expect(out.map((m) => [m.jobId, m.score])).toEqual([["job-0", 70]]);
  });
});

const scored = (...scores: number[]) => scores.map((score) => ({ score }) as RankedMatch);
const rules = { minScore: 70, minScoreFallback: 60, minResultsBeforeFallback: 3, maxResults: 4 };

describe("selectByThreshold", () => {
  it("keeps the strict threshold when enough clear it", () => {
    const r = selectByThreshold(scored(90, 80, 70, 65), rules);
    expect(r.usedThreshold).toBe(70);
    expect(r.results.map((m) => m.score)).toEqual([90, 80, 70]);
  });

  it("relaxes once when too few clear it", () => {
    const r = selectByThreshold(scored(90, 65, 60, 40), rules);
    expect(r.usedThreshold).toBe(60);
    expect(r.results.map((m) => m.score)).toEqual([90, 65, 60]);
  });

  it("caps the results but reports how many matched", () => {
    const r = selectByThreshold(scored(99, 98, 97, 96, 95, 94), rules);
    expect(r.results).toHaveLength(4);
    expect(r.matched).toBe(6);
  });
});

describe("mapBatchScores ties", () => {
  it("keeps the vector order between equal scores, whatever batch they came from", () => {
    const three: Ranked[] = [0.9, 0.8, 0.7].map((vectorScore, i) => ({
      cand: { ...jobs[0], jobId: `job-${i}` },
      vectorScore,
    }));
    const out = mapBatchScores(
      [[2], [0, 1]],
      [{ matches: [answer(1, 80)] }, { matches: [answer(2, 80), answer(1, 80)] }],
      three,
    );
    expect(out.map((m) => m.jobId)).toEqual(["job-0", "job-1", "job-2"]);
  });
});

describe("rerankAndSelect", () => {
  const many: Ranked[] = Array.from({ length: 3 * RERANK_BATCH_SIZE }, (_, i) => ({
    cand: { ...jobs[0], jobId: `job-${i}` },
    vectorScore: 1 - i / 100,
  }));
  const run = { ...rules, maxResults: many.length, concurrency: 2 };
  const all = (score: number) => ({
    matches: Array.from({ length: RERANK_BATCH_SIZE }, (_, i) => answer(i + 1, score)),
  });

  it("scores every job in three calls", async () => {
    const prompts: string[] = [];
    const out = await rerankAndSelect(
      profile,
      many,
      async (prompt) => {
        prompts.push(prompt);
        return all(80);
      },
      run,
    );
    expect(prompts).toHaveLength(3);
    expect(out.scored).toHaveLength(24);
    expect(out).toMatchObject({ batches: 3, failedBatches: 0, matched: 24, usedThreshold: 70 });
  });

  it("drops a failed batch and keeps the other two", async () => {
    const errors: number[] = [];
    const out = await rerankAndSelect(
      profile,
      many,
      async (_, batchIdx) => {
        if (batchIdx === 1) throw new Error("429");
        return all(80);
      },
      { ...run, onBatchError: (_, batchIdx) => errors.push(batchIdx) },
    );
    expect(out.scored).toHaveLength(16);
    expect(out.failedBatches).toBe(1);
    expect(errors).toEqual([1]);
  });

  it("throws when every batch fails, rather than reporting no matches", async () => {
    await expect(
      rerankAndSelect(
        profile,
        many,
        async () => {
          throw new Error("down");
        },
        run,
      ),
    ).rejects.toThrow("All 3 rerank batch(es) failed.");
  });

  it("leaves out a job the model did not score", async () => {
    const out = await rerankAndSelect(profile, many.slice(0, 2), async () => ({ matches: [answer(2, 90)] }), run);
    expect(out.scored.map((m) => m.jobId)).toEqual(["job-1"]);
  });
});
