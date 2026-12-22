// The breaker's rules, with a clock the test moves by hand.

import { beforeEach, describe, expect, it } from "vitest";
import {
  BAD_KEY_MS,
  Breaker,
  FIRST_COOL_OFF_MS,
  GONE_MS,
  MAX_BUSY_MS,
  MAX_COOL_OFF_MS,
} from "../src/breaker";

let now: number;
let breaker: Breaker;
beforeEach(() => {
  now = 1_000_000;
  breaker = new Breaker(() => now);
});

const open = (model = "big", key = "k1") => breaker.isOpen(key, model);
const fail = (times: number, outcome: "server" | "network" | "timeout" = "server") => {
  for (let i = 0; i < times; i++) breaker.record("k1", "big", outcome);
};

describe("a busy model", () => {
  it("waits for as long as the provider asked", () => {
    breaker.record("k1", "big", "busy", 30_000);
    expect(open()).toBe(true);
    expect(open("small")).toBe(false);
    expect(open("big", "k2")).toBe(false);
    now += 30_000;
    expect(open()).toBe(false);
  });

  it("is open to every caller once the wait is over, with no test call", () => {
    breaker.record("k1", "big", "busy", 2_000);
    now += 2_000;
    breaker.begin("k1", "big");
    expect(open()).toBe(false);
  });

  it("is never believed for more than an hour", () => {
    breaker.record("k1", "big", "busy", 24 * 60 * 60_000);
    now += MAX_BUSY_MS;
    expect(open()).toBe(false);
  });

  it("with no time given counts like any flaky failure", () => {
    breaker.record("k1", "big", "busy");
    breaker.record("k1", "big", "busy");
    expect(open()).toBe(false);
    breaker.record("k1", "big", "busy");
    expect(open()).toBe(true);
  });
});

describe("a flaky model", () => {
  it.each(["server", "network", "timeout"] as const)("is distrusted after three %s failures in a row", (outcome) => {
    fail(2, outcome);
    expect(open()).toBe(false);
    fail(1, outcome);
    expect(open()).toBe(true);
    now += FIRST_COOL_OFF_MS;
    expect(open()).toBe(false);
  });

  it("starts the count again once it answers", () => {
    fail(2);
    breaker.record("k1", "big", "ok");
    fail(2);
    expect(open()).toBe(false);
  });

  it("gets one test call after the cool-off, and others wait for it", () => {
    fail(3);
    now += FIRST_COOL_OFF_MS;
    expect(open()).toBe(false);
    breaker.begin("k1", "big");
    expect(open()).toBe(true);
    breaker.record("k1", "big", "ok");
    expect(open()).toBe(false);
  });

  it("waits twice as long each time the test call fails, up to five minutes", () => {
    fail(3);
    let cool = FIRST_COOL_OFF_MS;
    for (let i = 0; i < 6; i++) {
      now += cool;
      expect(open()).toBe(false);
      breaker.begin("k1", "big");
      fail(1);
      cool = Math.min(cool * 2, MAX_COOL_OFF_MS);
      now += cool - 1;
      expect(open()).toBe(true);
      now -= cool - 1;
    }
    expect(cool).toBe(MAX_COOL_OFF_MS);
  });

  it("lets another caller test when the first one gave up", () => {
    fail(3);
    now += FIRST_COOL_OFF_MS;
    breaker.begin("k1", "big");
    breaker.release("k1", "big");
    expect(open()).toBe(false);
  });
});

describe("a model that is gone or unpaid", () => {
  it.each(["gone", "payment"] as const)("is distrusted for an hour after one %s", (outcome) => {
    breaker.record("k1", "big", outcome);
    now += GONE_MS - 1;
    expect(open()).toBe(true);
    now += 1;
    expect(open()).toBe(false);
  });
});

describe("a refused key", () => {
  it("is distrusted for every model", () => {
    breaker.record("k1", "big", "key");
    expect(open("small")).toBe(true);
    expect(open("small", "k2")).toBe(false);
    now += BAD_KEY_MS;
    expect(open("small")).toBe(false);
  });
});

describe("a fault in our own request", () => {
  it.each(["bug", "schema"] as const)("never counts: %s", (outcome) => {
    for (let i = 0; i < 10; i++) breaker.record("k1", "big", outcome);
    expect(open()).toBe(false);
  });
});
