import { describe, expect, it } from "vitest";
import { consecutiveDays, jobsPerDay, runMinutes } from "../src/metrics";

describe("run metrics", () => {
  const run = (day: string, status = "ok", minutes = 10) => ({
    startedAt: new Date(`${day}T01:00:00Z`),
    finishedAt: new Date(new Date(`${day}T01:00:00Z`).getTime() + minutes * 60_000),
    status,
  });

  it("counts days in a row back from the latest good one", () => {
    expect(consecutiveDays([run("2026-12-12"), run("2026-12-13", "partial"), run("2026-12-14")])).toBe(3);
    expect(consecutiveDays([run("2026-12-11"), run("2026-12-13"), run("2026-12-14"), run("2026-12-14")])).toBe(2);
    expect(consecutiveDays([run("2026-12-14", "failed")])).toBe(0);
  });

  it("gives the median and longest run", () => {
    expect(runMinutes([run("2026-12-11", "ok", 4), run("2026-12-12", "ok", 20), run("2026-12-13", "ok", 6)])).toEqual({
      median: 6,
      max: 20,
    });
    expect(runMinutes([])).toBeNull();
  });

  it("divides the jobs by the time between runs", () => {
    const at = (iso: string, jobsNew: number, status = "ok") => ({
      startedAt: new Date(iso),
      finishedAt: null,
      status,
      jobsNew,
      jobsClosed: 1,
      jobsExpired: 1,
    });
    const runs = [
      at("2026-12-01T01:00:00Z", 9000), // outside the window
      at("2026-12-12T01:00:05Z", 500), // start of the window, not counted
      at("2026-12-12T13:00:00Z", 10, "failed"),
      at("2026-12-13T01:00:00Z", 40),
      at("2026-12-14T01:00:05Z", 50),
    ];
    const rate = jobsPerDay(runs, 2)!;
    expect(rate.days).toBeCloseTo(2);
    expect(rate.added).toBeCloseTo(50);
    expect(rate.closed).toBeCloseTo(3);
    expect(jobsPerDay([at("2026-12-12T01:00:00Z", 5)])).toBeNull();
  });
});
