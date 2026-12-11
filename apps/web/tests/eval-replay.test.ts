import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EVAL_DIR, loadLabels, loadPools, loadProfiles } from "@/eval/golden";
import { mean, scoreRun, scoreVector, type Run, type Scored } from "@/eval/score";

// Re-scores the golden set offline: no model, no database. These are the numbers
// in docs/NUMBERS.md, so a change to the metrics, the gates or the golden files
// that moves them has to be made on purpose.

const profiles = loadProfiles();
const pools = loadPools();
const labels = loadLabels();
const EMBEDDING = "cohere/embed-v4.0";
const load = (label: string) => JSON.parse(readFileSync(join(EVAL_DIR, "runs", `${label}.json`), "utf8")) as Run;

const rounded = (scored: Scored[]) => (["precision", "ndcg", "recall"] as const).map((k) => mean(scored, k).toFixed(3));

describe("ranking eval", () => {
  it.each([
    ["none", ["0.275", "0.437", "0.376"]],
    ["jd", ["0.325", "0.528", "0.501"]],
    ["jd+place", ["0.425", "0.811", "0.855"]],
  ] as const)("scores the vector order with gates: %s", (gates, expected) => {
    expect(rounded(scoreVector(profiles, pools, labels, EMBEDDING, gates))).toEqual(expected);
  });

  // Under the cut-off searches use: one run before the place gates with
  // contiguous batches, one with the gates, one with interleaved batches, and
  // one of the setup that shipped (gates and interleaved).
  it.each([
    ["base", ["0.325", "0.543", "0.473"]],
    ["gated", ["0.375", "0.642", "0.660"]],
    ["inter", ["0.425", "0.621", "0.806"]],
    ["ship", ["0.375", "0.597", "0.660"]],
  ])("replays the saved run %s", async (label, expected) => {
    expect(rounded(await scoreRun(load(label), profiles, pools, labels))).toEqual(expected);
  });

  it("still reproduces the baseline under the cut-off it was measured with", async () => {
    const scored = await scoreRun(load("base"), profiles, pools, labels, "70-else-60");
    expect(rounded(scored)).toEqual(["0.300", "0.516", "0.389"]);
  });
});
