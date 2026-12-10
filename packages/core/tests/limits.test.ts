import { describe, expect, it, vi } from "vitest";
import { billableTokens, nonNegativeIntOr } from "../src";

describe("nonNegativeIntOr", () => {
  it("reads a non-negative integer, zero included", () => {
    expect(nonNegativeIntOr("0", 5)).toBe(0);
    expect(nonNegativeIntOr("12", 5)).toBe(12);
  });

  it("falls back quietly when unset", () => {
    const onInvalid = vi.fn();
    expect(nonNegativeIntOr(undefined, 5, onInvalid)).toBe(5);
    expect(nonNegativeIntOr("", 5, onInvalid)).toBe(5);
    expect(onInvalid).not.toHaveBeenCalled();
  });

  it("falls back and reports a bad value", () => {
    const onInvalid = vi.fn();
    for (const raw of ["-1", "1.5", "lots"]) expect(nonNegativeIntOr(raw, 5, onInvalid)).toBe(5);
    expect(onInvalid.mock.calls.map((c) => c[0])).toEqual(["-1", "1.5", "lots"]);
    expect(nonNegativeIntOr("-1", 5)).toBe(5);
  });
});

describe("billableTokens", () => {
  it("counts uncached input plus output, and nothing on the user's own key", () => {
    expect(billableTokens({ ownKey: false, input: 3000, cached: 2500, output: 200 })).toBe(700);
    expect(billableTokens({ ownKey: false, input: 10, cached: 20, output: 5 })).toBe(5);
    expect(billableTokens({ ownKey: true, input: 3000, cached: 0, output: 200 })).toBe(0);
  });
});
