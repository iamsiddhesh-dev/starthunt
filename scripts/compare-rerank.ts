// Did a change to the re-rank prompt make matches worse? There is no ranking
// eval until Phase 3, so this is the stand-in: score the SAME frozen shortlist
// before and after, and compare against the noise the model already has.
//
//   npm run compare:rerank -- --freeze
//       Picks 24 active jobs from the database (16 with backend-ish titles, 8
//       without, so there are clear misfits) and writes their text to
//       scripts/fixtures/rerank-shortlist.json. Public job postings only; the
//       candidate is the made-up one in scripts/fixtures/synthetic-facts.json.
//   npm run compare:rerank -- --run <label>
//       Scores the frozen shortlist with THIS checkout's prompt and schema,
//       exactly as production batches it (8 per call, low reasoning effort, no
//       cache), and writes .next/rerank-<label>.json. Run it once on the old
//       code (a worktree) and once on the new.
//   npm run compare:rerank -- --compare <labelA> <labelB>
//       Prints the three checks below and PASS or FAIL. Free.
//
// Pass if all hold, using the noise measured on 2026-12-10 (two runs of the
// same prompt differed by 13.3 points a job on average; gpt-oss-20b put 22 of
// 24 jobs on the same side of the 60 cut as 120b):
//   - mean |score difference| <= 13.3
//   - >= 22 of 24 jobs on the same side of 60
//   - >= 8 of the top 10 in common
// One run per side is itself noisy; if a result is borderline, run the new side
// again rather than reading much into one number.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { extractStructured } from "@/lib/llm";
import { rerankPrompt, rerankSchema, type Candidate, type MatchProfile, type Ranked } from "@/lib/agent/match";
import type { ResumeFacts } from "@/lib/profile/resume";

const FIXTURES = join(process.cwd(), "scripts", "fixtures");
const SHORTLIST = join(FIXTURES, "rerank-shortlist.json");
const out = (label: string) => join(process.cwd(), ".next", `rerank-${label}.json`);

const NOISE = 13.3;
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

  // Two in flight, like production (RERANK_CONCURRENCY in match.ts).
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const batch = batches[next++];
      const ranked: Ranked[] = batch.map((cand) => ({ cand, vectorScore: 0 }));
      const result = await extractStructured({ task: "rerank", prompt: rerankPrompt(p, ranked), schema: rerankSchema });
      for (const m of result.matches) {
        const job = batch[m.jobIndex - 1];
        if (job) scores[job.jobId] = m.score;
      }
    }
  };
  await Promise.all([worker(), worker()]);

  const missing = jobs.filter((j) => scores[j.jobId] === undefined).length;
  writeFileSync(out(label), JSON.stringify(scores, null, 2));
  console.log(`scored ${jobs.length - missing}/${jobs.length} jobs -> ${out(label)}`);
}

function compare(a: string, b: string) {
  const A = JSON.parse(readFileSync(out(a), "utf8")) as Record<string, number>;
  const B = JSON.parse(readFileSync(out(b), "utf8")) as Record<string, number>;
  const ids = Object.keys(A).filter((id) => id in B);
  const meanDiff = ids.reduce((s, id) => s + Math.abs(A[id] - B[id]), 0) / ids.length;
  const sameSide = ids.filter((id) => A[id] >= 60 === B[id] >= 60).length;
  const top = (S: Record<string, number>) =>
    new Set([...ids].sort((x, y) => S[y] - S[x]).slice(0, 10));
  const topA = top(A);
  const overlap = [...top(B)].filter((id) => topA.has(id)).length;

  const checks = [
    [`mean |difference| ${meanDiff.toFixed(1)} <= ${NOISE}`, meanDiff <= NOISE],
    [`same side of 60: ${sameSide}/${ids.length} (need >= ${ids.length - 2})`, sameSide >= ids.length - 2],
    [`top-10 overlap: ${overlap}/10 (need >= 8)`, overlap >= 8],
  ] as const;
  for (const [text, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
  console.log(`\n${a} vs ${b}: ${checks.every(([, ok]) => ok) ? "PASS" : "FAIL"} (${ids.length} jobs compared)`);
}

const args = process.argv.slice(2);
const task = args.includes("--freeze")
  ? freeze()
  : args.includes("--run")
    ? run(args[args.indexOf("--run") + 1] ?? "new")
    : args.includes("--compare")
      ? Promise.resolve(compare(args[args.indexOf("--compare") + 1], args[args.indexOf("--compare") + 2]))
      : Promise.reject(new Error("Use --freeze, --run <label> or --compare <a> <b>."));

task
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
