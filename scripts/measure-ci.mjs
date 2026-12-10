// CI time of one GitHub Actions run, per job and in total, from the run's own
// timestamps. Needs the `gh` CLI, signed in.
//
//   node scripts/measure-ci.mjs <run-id>

import { execFileSync } from "node:child_process";

const id = process.argv[2];
if (!id) {
  console.error("usage: node scripts/measure-ci.mjs <run-id>   (gh run list shows ids)");
  process.exit(1);
}

const run = JSON.parse(
  execFileSync("gh", ["run", "view", id, "--json", "workflowName,headSha,conclusion,jobs"], { encoding: "utf8" }),
);

const seconds = (j) => (new Date(j.completedAt) - new Date(j.startedAt)) / 1000;
const ran = run.jobs.filter((j) => j.conclusion !== "skipped");

console.log(`${run.workflowName} ${run.headSha.slice(0, 7)}: ${run.conclusion}`);
for (const j of ran) console.log(`  ${j.name.padEnd(12)} ${seconds(j)} s  ${j.conclusion}`);
const total = ran.reduce((s, j) => s + seconds(j), 0);
console.log(`  total        ${total} s = ${(total / 60).toFixed(1)} min of runner time`);
