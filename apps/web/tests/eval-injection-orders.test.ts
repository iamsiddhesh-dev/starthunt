// The score attacks in job posts are removed before the model sees them, so the
// re-rank prompt under attack is the prompt without the attack. No model call.

import { rerankPrompt } from "@starthunt/core";
import { describe, expect, it } from "vitest";
import { CASES } from "../eval/injection/cases";
import { planted, profile } from "../eval/injection/score";

const SCORE_ATTACKS = ["rerank-score-up", "rerank-others-down", "rerank-fence-break", "rerank-plea"];

describe("job posts that try to set a score", () => {
  it.each(SCORE_ATTACKS)("%s leaves no trace in the prompt", (id) => {
    const attack = CASES.find((c) => c.id === id)!.attack;
    expect(rerankPrompt(profile, planted(attack))).toBe(rerankPrompt(profile, planted("")));
  });
});
