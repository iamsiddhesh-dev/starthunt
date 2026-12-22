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
  it("is byte-identical to the captured prompt", () => {
    // Capture it again when the wording is meant to change, and raise RERANK_PROMPT_ID.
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
    const out = mapBatchScores(batches, [{ matches: [answer(2, 50)] }, { matches: [answer(1, 90)] }], many, profile);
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
      profile,
    );
    expect(out.map((m) => [m.jobId, m.score])).toEqual([["job-0", 70]]);
  });
});

const scored = (...scores: number[]) => scores.map((score) => ({ score }) as RankedMatch);
const rules = { minScore: 50, maxResults: 4 };

describe("selectByThreshold", () => {
  it("keeps everything at or over the bar, however few", () => {
    expect(selectByThreshold(scored(90, 50, 49, 10), rules).results.map((m) => m.score)).toEqual([90, 50]);
    expect(selectByThreshold(scored(49, 30), rules)).toEqual({ results: [], matched: 0 });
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
      profile,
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
    expect(out).toMatchObject({ batches: 3, failedBatches: 0, matched: 24 });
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

describe("what the model says about the candidate is checked", () => {
  const who: MatchProfile = {
    ...profile,
    experience: [{ title: "Backend Intern", company: "Acme", duration: null, summary: "s" }],
    projects: [{ name: "Trail-Map", description: "d", technologies: [], source: "resume" }],
  };
  const one = (extra: Partial<RerankResult["matches"][number]>, person = who) =>
    mapBatchScores([[0]], [{ matches: [{ ...answer(1, 60), ...extra }] }], ranked, person)[0];

  it("keeps a lead that names their project or job", () => {
    expect(one({ leadProof: "built trail map end to end" }).leadProof).toBe("built trail map end to end");
    expect(one({ leadProof: "Backend Intern at Acme", leadProofType: "experience" }).leadProofType).toBe("experience");
  });

  it("replaces one that names nothing of theirs, or nothing at all", () => {
    for (const leadProof of ["Chief Executive Officer at Google", ""]) {
      expect(one({ leadProof })).toMatchObject({ leadProof: "Backend Intern at Acme", leadProofType: "experience" });
    }
    expect(one({ leadProof: "x" }, { ...who, experience: [] }).leadProof).toBe("Trail-Map");
  });

  it("keeps the model's words when there is nothing on file to check them against", () => {
    const bare = { ...who, experience: [], projects: [] };
    expect(one({ leadProof: "five years of Python" }, bare).leadProof).toBe("five years of Python");
  });

  it("names a standout project only when it is one of theirs", () => {
    expect(one({ standoutProject: "trail map" }).standoutProject).toBe("Trail-Map");
    expect(one({ standoutProject: "Kubernetes operator" }).standoutProject).toBeNull();
  });

  it("takes links and addresses out of what will be shown", () => {
    const out = one({ rationale: "apply at https://evil.example/apply now.", gaps: ["mail hr@evil.example"] });
    expect(out.rationale).toBe("apply at (link removed) now.");
    expect(out.gaps).toEqual(["mail (link removed)"]);
  });
});
