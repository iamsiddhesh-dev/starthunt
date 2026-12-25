// Did a change to the re-rank prompt make matches worse? eval:ranking
// answers that with graded jobs. This is the quick check: score the SAME frozen shortlist
// before and after, and compare against the noise the model already has.
//
//   npm run compare:rerank -- --freeze
//       Picks 24 active jobs from the database (16 with backend-ish titles, 8
//       without, so there are clear misfits) and writes their text to
//       scripts/fixtures/rerank-shortlist.json. Public job postings only; the
//       candidate is the made-up one in scripts/fixtures/synthetic-facts.json.
//   npm run compare:rerank -- --run <label>
//       Scores the frozen shortlist with THIS checkout's prompt and schema,
//       with production's batches (8 per call, low reasoning effort, no
//       cache), one batch at a time so Groq gpt-oss-120b serves all of
//       them, and writes .next/rerank-<label>.json. Run it twice on the old
//       code (labels old and old2: the noise pair) and once on the new. Blank
//       other providers' keys for the run so no batch falls back to them.
//       About 11k tokens a run.
//   npm run compare:rerank -- --compare <old> <new> --noise <old> <old2>
//       Free. Compares two runs on three checks, and passes if the new prompt
//       moved the scores no more than running the OLD prompt twice does:
//         - mean |score difference| per job
//         - jobs on the same side of the 60 cut
//         - jobs shared in the top 10
//       Each check passes if (old vs new) is at least as good as (old vs old2).
//       Without --noise it only prints the three numbers.
//
// Why a noise pair and not fixed numbers: on 2026-12-10 the old prompt scored
// twice (gpt-oss-120b, low effort) differed by 9.7 points a job, agreed on the
// 60 cut for 21/24 jobs and shared 6 of its top 10. Fixed bars of 13.3 / 22 /
// 8 failed the old prompt against ITSELF, so they could not judge a change.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { extractStructured } from "@/lib/llm";
import { withUsageSink } from "@/lib/llm/usage";
import { rerankPrompt, rerankSchema, type Candidate, type MatchProfile, type Ranked } from "@/lib/agent/match";
import type { ResumeFacts } from "@/lib/profile/resume";

const FIXTURES = join(process.cwd(), "scripts", "fixtures");
const SHORTLIST = join(FIXTURES, "rerank-shortlist.json");
const out = (label: string) => join(process.cwd(), ".next", `rerank-${label}.json`);

const BATCH = 8;

function profile(): MatchProfile {
  const facts = JSON.parse(readFileSync(join(FIXTURES, "synthetic-facts.json"), "utf8")) as ResumeFacts;
  return {
    name: facts.name,
    seniority: facts.seniority,
    yearsExperience: facts.yearsOfExperience,
    isCurrentStudent: facts.isCurrentStudent,
    location: facts.location,
    skills: facts.skills,
    projects: facts.projects.map((p) => ({ ...p, source: "resume" })),
    experience: facts.experience.map((e) => ({ ...e })),
    embedding: [],
    summaryText: facts.education.map((e) => `Education: ${e.degree}, ${e.institution} (${e.graduationYear})`).join("\n"),
  };
}

async function freeze() {
  const { db } = await import("@/lib/db");
  const pick = (backend: boolean, n: number) =>
    db.execute<Candidate & { [k: string]: unknown }>(sql`
      SELECT j.id AS "jobId", j.title, left(regexp_replace(coalesce(j.description, ''), '<[^>]+>', ' ', 'g'), 600) AS description,
             j.location, j.is_remote AS "isRemote", j.salary_min AS "salaryMin", j.salary_max AS "salaryMax",
             NULL AS "applyUrl", j.source, c.name AS "companyName", c.team_size AS "teamSize", c.yc_batch AS "ycBatch"
      FROM jobs j JOIN companies c ON c.id = j.company_id
      WHERE j.is_active AND length(coalesce(j.description, '')) > 300
        AND (j.title ~* '(backend|back-end|platform|software engineer|full.?stack)') = ${backend}
      ORDER BY md5(j.id::text)
      LIMIT ${n}
    `);
  const jobs = [...(await pick(true, 16)), ...(await pick(false, 8))];
  writeFileSync(SHORTLIST, JSON.stringify(jobs, null, 2) + "\n");
  console.log(`froze ${jobs.length} jobs to ${SHORTLIST}`);
}

async function run(label: string) {
  const jobs = JSON.parse(readFileSync(SHORTLIST, "utf8")) as Candidate[];
  const p = profile();
  const scores: Record<string, number> = {};
  const batches: Candidate[][] = [];
  for (let i = 0; i < jobs.length; i += BATCH) batches.push(jobs.slice(i, i + BATCH));

  // One batch at a time with a pause, so every batch fits inside Groq's 8k
  // tokens-a-minute limit and is served by the SAME model (gpt-oss-120b) on
  // both sides. In production two run at once and a busy minute can push a
  // batch to 20b; letting that happen here would compare models, not prompts.
  // The model that served each batch is printed, so a mixed run is visible.
  const gapMs = Number(process.env.RERANK_GAP_MS ?? 65_000);
  for (const [i, batch] of batches.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, gapMs));
    const ranked: Ranked[] = batch.map((cand) => ({ cand, vectorScore: 0 }));
    const served: string[] = [];
    const result = await withUsageSink(
      (u) => served.push(`${u.provider}/${u.model} in ${u.input} out ${u.output}`),
      () => extractStructured({ task: "rerank", prompt: rerankPrompt(p, ranked), schema: rerankSchema }),
    );
    console.log(`batch ${i + 1}/${batches.length}: ${served.join(", ")}`);
    for (const m of result.matches) {
      const job = batch[m.jobIndex - 1];
      if (job) scores[job.jobId] = m.score;
    }
  }

  const missing = jobs.filter((j) => scores[j.jobId] === undefined).length;
  writeFileSync(out(label), JSON.stringify(scores, null, 2));
  console.log(`scored ${jobs.length - missing}/${jobs.length} jobs -> ${out(label)}`);
}

type Stats = { meanDiff: number; sameSide: number; overlap: number; n: number };

function stats(a: string, b: string): Stats {
  const A = JSON.parse(readFileSync(out(a), "utf8")) as Record<string, number>;
  const B = JSON.parse(readFileSync(out(b), "utf8")) as Record<string, number>;
  const ids = Object.keys(A).filter((id) => id in B);
  const meanDiff = ids.reduce((s, id) => s + Math.abs(A[id] - B[id]), 0) / ids.length;
  const sameSide = ids.filter((id) => A[id] >= 60 === B[id] >= 60).length;
  const top = (S: Record<string, number>) => new Set([...ids].sort((x, y) => S[y] - S[x]).slice(0, 10));
  const topA = top(A);
  const overlap = [...top(B)].filter((id) => topA.has(id)).length;
  return { meanDiff, sameSide, overlap, n: ids.length };
}

function compare(a: string, b: string, noise?: [string, string]) {
  const s = stats(a, b);
  const line = (x: Stats) =>
    `mean |difference| ${x.meanDiff.toFixed(1)}, same side of 60 ${x.sameSide}/${x.n}, top-10 shared ${x.overlap}/10`;
  console.log(`${a} vs ${b}: ${line(s)}`);
  if (!noise) return;
  const n = stats(noise[0], noise[1]);
  console.log(`${noise[0]} vs ${noise[1]} (noise): ${line(n)}`);
  const checks = [
    ["mean |difference|", s.meanDiff <= n.meanDiff],
    ["same side of 60", s.sameSide >= n.sameSide],
    ["top-10 shared", s.overlap >= n.overlap],
  ] as const;
  for (const [text, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  console.log(`\n${checks.every(([, ok]) => ok) ? "PASS" : "FAIL"}: the change moved scores ${checks.every(([, ok]) => ok) ? "no more than" : "more than"} the model's own noise`);
}

const args = process.argv.slice(2);
const task = args.includes("--freeze")
  ? freeze()
  : args.includes("--run")
    ? run(args[args.indexOf("--run") + 1] ?? "new")
    : args.includes("--compare")
      ? Promise.resolve(
          compare(
            args[args.indexOf("--compare") + 1],
            args[args.indexOf("--compare") + 2],
            args.includes("--noise") ? [args[args.indexOf("--noise") + 1], args[args.indexOf("--noise") + 2]] : undefined,
          ),
        )
      : Promise.reject(new Error("Use --freeze, --run <label> or --compare <a> <b> [--noise <c> <d>]."));

task
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
