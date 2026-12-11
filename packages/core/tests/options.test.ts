import { describe, expect, it } from "vitest";
import { resolveMatchOptions } from "../src";

describe("resolveMatchOptions", () => {
  it("scores 24 jobs and returns at most the number scored", () => {
    expect(resolveMatchOptions(2, {})).toEqual({
      topK: 24,
      window: 150,
      minScore: 70,
      minScoreFallback: 60,
      minResultsBeforeFallback: 5,
      maxResults: 24,
      layout: "interleaved",
      maxYears: 3,
      dropSeniorTitles: false,
    });
  });

  it("lowers the cap when asked", () => {
    expect(resolveMatchOptions(2, { maxResults: 10 }).maxResults).toBe(10);
  });

  it("clamps a cap above the number scored", () => {
    expect(resolveMatchOptions(2, { maxResults: 40 }).maxResults).toBe(24);
    expect(resolveMatchOptions(2, { vectorTopK: 48, maxResults: 40 }).maxResults).toBe(40);
  });

  it("widens the shortlist with topK, and takes the caller's seniority overrides", () => {
    const o = resolveMatchOptions(0, { vectorTopK: 40, maxYearsRequired: 5, dropSeniorTitles: false });
    expect(o).toMatchObject({ window: 240, maxYears: 5, dropSeniorTitles: false });
    expect(resolveMatchOptions(0, {})).toMatchObject({ maxYears: 2, dropSeniorTitles: true });
    expect(resolveMatchOptions(0, { candidateCap: 600 }).window).toBe(600);
  });
});
