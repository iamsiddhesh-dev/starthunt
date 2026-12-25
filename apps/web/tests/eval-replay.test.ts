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
const COHERE = "cohere/embed-v4.0";
const BGE = "workersai/bge-m3";
const load = (label: string) => JSON.parse(readFileSync(join(EVAL_DIR, "runs", `${label}.json`), "utf8")) as Run;

const rounded = (scored: Scored[]) => (["precision", "ndcg", "recall"] as const).map((k) => mean(scored, k).toFixed(3));

describe("ranking eval", () => {
  it.each([
    [COHERE, "none", ["0.325", "0.441", "0.142"]],
    [COHERE, "jd", ["0.400", "0.496", "0.225"]],
    [COHERE, "jd+place", ["0.600", "0.693", "0.392"]],
    [BGE, "none", ["0.400", "0.376", "0.239"]],
    [BGE, "jd", ["0.400", "0.409", "0.239"]],
    [BGE, "jd+place", ["0.425", "0.452", "0.253"]],
  ] as const)("scores the %s order with gates: %s", (model, gates, expected) => {
    expect(rounded(scoreVector(profiles, pools, labels, model, gates))).toEqual(expected);
  });

  // Under the cut-off searches use: one run before the place gates with
  // contiguous batches, one with the gates, one with interleaved batches, and
  // one of the setup that shipped (gates and interleaved). Those four saw only
  // the first 24 jobs of each pool. The last four compare the two models.
  it.each([
    ["base", ["0.325", "0.408", "0.133"]],
    ["gated", ["0.375", "0.460", "0.189"]],
    ["inter", ["0.425", "0.467", "0.231"]],
    ["ship", ["0.375", "0.444", "0.189"]],
    ["cohere-wide", ["0.675", "0.713", "0.447"]],
    ["cohere-wide2", ["0.675", "0.657", "0.447"]],
    ["bge", ["0.475", "0.439", "0.294"]],
    ["bge2", ["0.475", "0.498", "0.258"]],
    // The re-rank prompt with the job text fenced, not shipped: it missed the
    // 0.675 bar of the two Cohere runs above.
    ["fenced", ["0.675", "0.652", "0.456"]],
    ["fenced2", ["0.525", "0.626", "0.331"]],
    // Under the newer job rules: the wording in use, then the same one tidied.
    ["rules", ["0.625", "0.661", "0.428"]],
    ["neutral", ["0.625", "0.636", "0.392"]],
    ["neutral2", ["0.600", "0.648", "0.378"]],
  ])("replays the saved run %s", async (label, expected) => {
    expect(rounded(await scoreRun(load(label), profiles, pools, labels))).toEqual(expected);
  });

  it("still reproduces the baseline under the cut-off it was measured with", async () => {
    const scored = await scoreRun(load("base"), profiles, pools, labels, "70-else-60");
    expect(rounded(scored)).toEqual(["0.300", "0.392", "0.119"]);
  });
});
