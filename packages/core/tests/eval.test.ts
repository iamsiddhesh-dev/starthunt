import { describe, expect, it } from "vitest";
import { meanAndRange, ndcgAtK, precisionAtK, recallAtK, scoreRanking } from "../src";

const grades = new Map([
  ["a", 3],
  ["b", 2],
  ["c", 1],
  ["d", 0],
]);

describe("precisionAtK", () => {
  it("counts grades 2 and 3, and always divides by k", () => {
    expect(precisionAtK(["a", "c", "d", "b"], grades, 4)).toBe(0.5);
    expect(precisionAtK(["a", "b"], grades, 10)).toBe(0.2);
    expect(precisionAtK([], grades, 10)).toBe(0);
  });

  it("treats a job with no grade as not relevant", () => {
    expect(precisionAtK(["x", "a"], grades, 2)).toBe(0.5);
  });
});

describe("recallAtK", () => {
  it("is the share of relevant jobs that made the first k", () => {
    expect(recallAtK(["a", "d", "b"], grades, 2)).toBe(0.5);
    expect(recallAtK(["a", "b"], grades, 10)).toBe(1);
  });

  it("is 0 when nothing is relevant", () => {
    expect(recallAtK(["d"], new Map([["d", 0]]), 10)).toBe(0);
  });
});

describe("ndcgAtK", () => {
  it("is 1 for the best order", () => {
    expect(ndcgAtK(["a", "b", "c", "d"], grades, 10)).toBe(1);
  });

  it("loses score when a better job sits lower", () => {
    // (3 + 7/log2(3)) / (7 + 3/log2(3))
    expect(ndcgAtK(["b", "a"], grades, 2)).toBeCloseTo(0.834, 3);
  });

  it("measures against every graded job, so leaving one out costs", () => {
    expect(ndcgAtK(["b"], grades, 10)).toBeLessThan(0.4);
    expect(ndcgAtK([], grades, 10)).toBe(0);
    expect(ndcgAtK(["d"], new Map([["d", 0]]), 10)).toBe(0);
  });
});

describe("scoreRanking and meanAndRange", () => {
  it("collects the three measures at 10", () => {
    // Under 1: the grade-1 job is left out.
    expect(scoreRanking(["a", "b"], grades)).toEqual({
      precision: 0.2,
      ndcg: expect.closeTo(0.947, 3),
      recall: 1,
      shown: 2,
    });
  });

  it("gives the mean with the lowest and highest", () => {
    expect(meanAndRange([0.2, 0.4, 0.9])).toEqual({ mean: 0.5, min: 0.2, max: 0.9 });
  });
});
