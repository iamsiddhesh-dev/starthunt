// What an embedding costs, in time and in Workers AI neurons.
//
//   pnpm --filter web measure:embeddings             20 single queries per model
//   pnpm --filter web measure:embeddings -- --runs   the backfill, from the logs
//
// The first form embeds one profile per request, as a profile save does, and
// times each from this machine (not from where the site runs). --runs adds up
// the "bge-m3: N embedded, M neurons" lines of the embed-jobs and harvest
// workflows with the gh CLI; GitHub keeps logs for 90 days.

import { execFileSync } from "node:child_process";
import { embeddingTextFor, loadProfiles } from "../eval/golden";
import { embedTexts } from "@/lib/llm";
import { embedBge } from "@/lib/llm/embeddings";

const SAMPLES = 20; // the Cohere trial key allows 1,000 calls a month

// Nearest-rank percentile.
const percentile = (sorted: number[], p: number) => sorted[Math.ceil((p / 100) * sorted.length) - 1];

async function latency() {
  const texts = loadProfiles().map((p) => p.embeddingText ?? embeddingTextFor(p));
  let neurons = 0;
  const models: [string, (text: string) => Promise<unknown>][] = [
    ["cohere/embed-v4.0", (t) => embedTexts([t], "query")],
    ["workersai/bge-m3", async (t) => (neurons += (await embedBge([t])).neurons)],
  ];

  console.log(`${new Date().toISOString().slice(0, 10)}, ${SAMPLES} single queries each`);
  console.log("model                 p50 ms   p95 ms");
  for (const [name, embed] of models) {
    await embed(texts[0]); // the first request opens the connection; not counted
    if (name === "workersai/bge-m3") neurons = 0;
    const times: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const started = performance.now();
      await embed(texts[i % texts.length]);
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    console.log(
      `${name.padEnd(20)} ${percentile(times, 50).toFixed(0).padStart(7)} ${percentile(times, 95).toFixed(0).padStart(8)}`,
    );
  }
  console.log(`bge-m3 neurons per query: ${(neurons / SAMPLES).toFixed(2)}`);
}

function gh(...args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function runs() {
  const days = new Map<string, { jobs: number; neurons: number; runs: number }>();
  for (const workflow of ["embed-jobs.yml", "harvest.yml"]) {
    const list = JSON.parse(
      gh("run", "list", "-w", workflow, "-L", "100", "--json", "databaseId,createdAt,status"),
    ) as { databaseId: number; createdAt: string; status: string }[];
    for (const run of list) {
      // bge-m3 was first written on this day.
      if (run.status !== "completed" || run.createdAt < "2026-12-20") continue;
      const line = /bge-m3: (\d+) embedded, (\d+) neurons/.exec(gh("run", "view", String(run.databaseId), "--log"));
      if (!line) continue;
      const day = run.createdAt.slice(0, 10); // UTC, as the free allowance resets
      const total = days.get(day) ?? { jobs: 0, neurons: 0, runs: 0 };
      days.set(day, { jobs: total.jobs + Number(line[1]), neurons: total.neurons + Number(line[2]), runs: total.runs + 1 });
    }
  }
  console.log("day (UTC)    runs    jobs  neurons  per job");
  for (const [day, t] of [...days].sort()) {
    console.log(
      `${day}  ${String(t.runs).padStart(5)} ${String(t.jobs).padStart(7)} ${String(t.neurons).padStart(8)} ${(t.neurons / (t.jobs || 1)).toFixed(2).padStart(8)}`,
    );
  }
}

async function main() {
  if (process.argv.includes("--runs")) runs();
  else await latency();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
