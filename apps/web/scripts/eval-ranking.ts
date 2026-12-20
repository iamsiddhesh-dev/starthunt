// The ranking eval. Grades and job pools are in eval/golden/.
//
//   pnpm --filter web eval:ranking -- --vector            free, offline
//   pnpm --filter web eval:ranking -- --replay base base2  free, offline
//   pnpm --filter web eval:ranking -- --run base           live, about 40k tokens
//   pnpm --filter web eval:ranking -- --compare base base2  free, offline
//   pnpm --filter web eval:ranking -- --cutoffs gated gated2  free, offline
//
// --vector and --run take --embedding workersai/bge-m3 (default Cohere).
// --run takes --layout interleaved and --no-place-gates. --replay takes
// --cutoff 70-else-60|60|50|40|none in place of the score cut-off searches use.
//
// A live run sends each candidate's pool through the same code a search uses
// (rerankAndSelect) with the same prompt, schema and reasoning effort, but pinned
// to one model and with no cache. Every batch is saved to eval/runs/<label>.json
// as it arrives, so a run that hits a rate limit carries on from there when
// started again. Use a test key: the free daily allowance is shared with search.
//
//   precision@10  relevant jobs (grade 2 or 3) in the first 10, over 10
//   nDCG@10       the same ten, weighted by grade and position, 1 = best order
//   recall@10     share of all relevant jobs that made the first 10

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rerankAndSelect, rerankSchema, resolveMatchOptions } from "@starthunt/core";
import { EVAL_DIR, loadLabels, loadPools, loadProfiles, matchProfileFor } from "../eval/golden";
import {
  compareRuns,
  CUTOFFS,
  DEFAULT_EMBEDDING,
  gated,
  mean,
  scoreRun,
  scoreVector,
  tryCutoff,
  type Cutoff,
  type Run,
  type Scored,
} from "../eval/score";

const MODEL = "openai/gpt-oss-120b";
// Groq's free tier allows 8,000 tokens a minute and a batch is about 3,600.
const GAP_MS = 28_000;
const MAX_ATTEMPTS = 6;

const profiles = loadProfiles();
const pools = loadPools();
const labels = loadLabels();
const runFile = (label: string) => join(EVAL_DIR, "runs", `${label}.json`);
const loadRun = (label: string) => JSON.parse(readFileSync(runFile(label), "utf8")) as Run;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function print(title: string, scored: Scored[]) {
  console.log(`\n${title}`);
  console.log("profile              P@10   nDCG@10  recall@10  shown");
  for (const { profileId, score: s } of scored) {
    console.log(
      `${profileId.padEnd(18)} ${s.precision.toFixed(2).padStart(6)} ${s.ndcg.toFixed(3).padStart(9)} ${s.recall.toFixed(2).padStart(10)} ${String(s.shown).padStart(6)}`,
    );
  }
  console.log(
    `${"mean".padEnd(18)} ${mean(scored, "precision").toFixed(3).padStart(6)} ${mean(scored, "ndcg").toFixed(3).padStart(9)} ${mean(scored, "recall").toFixed(2).padStart(10)}`,
  );
}

async function live(label: string, layout: "contiguous" | "interleaved", placeGates: boolean, embedding: string) {
  const { extractStructured } = await import("@/lib/llm");
  const { withUsageSink } = await import("@/lib/llm/usage");
  mkdirSync(join(EVAL_DIR, "runs"), { recursive: true });
  const run: Run = existsSync(runFile(label))
    ? loadRun(label)
    : {
        label,
        model: MODEL,
        embedding,
        layout,
        placeGates,
        createdAt: new Date().toISOString(),
        tokens: { input: 0, output: 0, calls: 0 },
        seconds: 0,
        profiles: {},
      };
  if ((run.embedding ?? DEFAULT_EMBEDDING) !== embedding) {
    throw new Error(`${label} was started with another embedding model. Use a new label.`);
  }
  const save = () => writeFileSync(runFile(label), JSON.stringify(run, null, 2) + "\n");
  let lastCall = 0;

  for (const profile of profiles) {
    const pool = pools.find((p) => p.profileId === profile.id)!;
    const ranked = gated(profile, pool, embedding, run.placeGates ?? false);
    const ids = ranked.map((r) => r.cand.jobId);
    const saved = (run.profiles[profile.id] ??= { ranked: ids, batches: [] });
    if (saved.ranked.join() !== ids.join()) {
      throw new Error(`${label} was started with other jobs for ${profile.id}. Use a new label.`);
    }

    const out = await rerankAndSelect(
      matchProfileFor(profile),
      ranked,
      async (prompt, batchIdx) => {
        if (saved.batches[batchIdx]) return saved.batches[batchIdx];
        for (let attempt = 1; ; attempt++) {
          await sleep(Math.max(0, lastCall + GAP_MS - Date.now()));
          lastCall = Date.now();
          try {
            const result = await withUsageSink(
              (u) => {
                run.tokens.input += u.input;
                run.tokens.output += u.output;
                run.tokens.calls += 1;
              },
              () => extractStructured({ task: "rerank", prompt, schema: rerankSchema, onlyModel: MODEL }),
            );
            run.seconds += (Date.now() - lastCall) / 1000;
            saved.batches[batchIdx] = result;
            save();
            return result;
          } catch (err) {
            if (attempt >= MAX_ATTEMPTS) throw err;
            console.error(`  attempt ${attempt} failed, waiting a minute: ${(err as Error).message.slice(0, 200)}`);
            await sleep(60_000);
          }
        }
      },
      { ...resolveMatchOptions(profile.resumeFacts.yearsOfExperience, {}), layout: run.layout, concurrency: 1 },
    );
    if (out.failedBatches > 0) {
      throw new Error(`${out.failedBatches} batch(es) of ${profile.id} failed. Run the same label again to finish it.`);
    }
    console.log(`${profile.id}: ${ids.length} jobs scored, ${out.matched} shown`);
  }
  save();
  console.log(
    `\n${run.tokens.calls} calls, ${run.tokens.input} tokens in, ${run.tokens.output} out, ${run.seconds.toFixed(0)} s in the model`,
  );
  print(label, await scoreRun(run, profiles, pools, labels));
}

async function main() {
  const args = process.argv.slice(2);
  // The values that follow a flag, up to the next flag.
  const after = (flag: string) => {
    const rest = args.slice(args.indexOf(flag) + 1);
    const end = rest.findIndex((a) => a.startsWith("--"));
    return end === -1 ? rest : rest.slice(0, end);
  };
  const cutoff = args.includes("--cutoff") ? (after("--cutoff")[0] as Cutoff) : undefined;
  if (cutoff && !(cutoff in CUTOFFS)) throw new Error(`--cutoff is one of ${Object.keys(CUTOFFS).join(", ")}`);

  const embedding = args.includes("--embedding") ? after("--embedding")[0] : DEFAULT_EMBEDDING;

  if (args.includes("--vector")) {
    console.log(`embedding: ${embedding}`);
    print("vector similarity only", scoreVector(profiles, pools, labels, embedding, "none"));
    print("vector similarity + JD gates", scoreVector(profiles, pools, labels, embedding, "jd"));
    print("vector similarity + JD and place gates", scoreVector(profiles, pools, labels, embedding, "jd+place"));
  } else if (args.includes("--replay")) {
    const runs: { label: string; scored: Scored[] }[] = [];
    for (const label of after("--replay")) {
      const run = loadRun(label);
      const scored = await scoreRun(run, profiles, pools, labels, cutoff);
      print(
        `${label}: ${run.model}, ${run.tokens.calls} calls, ${run.tokens.input + run.tokens.output} tokens, ${run.seconds.toFixed(0)} s`,
        scored,
      );
      runs.push({ label, scored });
    }
    for (const key of ["precision", "ndcg", "recall"] as const) {
      const values = runs.map((r) => mean(r.scored, key));
      console.log(
        `${key}: mean ${(values.reduce((a, b) => a + b, 0) / values.length).toFixed(3)}, runs ${values.map((v) => v.toFixed(3)).join(", ")}`,
      );
    }
  } else if (args.includes("--cutoffs")) {
    const runs = after("--cutoffs").map(loadRun);
    console.log("cut-off      precision@10  nDCG@10  recall@10  shown  good  grade 0");
    for (const name of Object.keys(CUTOFFS) as Cutoff[]) {
      const t = await tryCutoff(name, runs, profiles, pools, labels);
      console.log(
        `${name.padEnd(12)} ${t.precision.toFixed(3).padStart(12)} ${t.ndcg.toFixed(3).padStart(8)} ${t.recall.toFixed(2).padStart(10)} ${t.shown.toFixed(1).padStart(6)} ${t.good.toFixed(1).padStart(5)} ${t.bad.toFixed(1).padStart(8)}`,
      );
    }
  } else if (args.includes("--compare")) {
    const [a, b] = after("--compare").map(loadRun);
    const d = await compareRuns(a, b, profiles, pools);
    console.log(
      `${a.label} vs ${b.label}: ${d.scoreGap.toFixed(1)} points apart per job over ${d.jobs} jobs, ${d.top10Overlap.toFixed(1)} of the top 10 shared`,
    );
  } else if (args.includes("--run")) {
    const layout = args.includes("interleaved") ? "interleaved" : "contiguous";
    await live(after("--run")[0] ?? "base", layout, !args.includes("--no-place-gates"), embedding);
  } else {
    console.log("Pass --vector, --replay <label...>, --cutoffs <label...>, --compare <a> <b> or --run <label>.");
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
