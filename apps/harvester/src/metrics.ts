// The numbers about harvest runs that need more than one SQL line.

export type RunRow = { startedAt: Date; finishedAt: Date | null; status: string };

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Days in a row, ending at the latest successful one, that had a run that did not fail. */
export function consecutiveDays(runs: RunRow[]): number {
  const good = new Set(runs.filter((r) => r.status === "ok" || r.status === "partial").map((r) => day(r.startedAt)));
  if (good.size === 0) return 0;
  const cursor = new Date([...good].sort().at(-1)!);
  let n = 0;
  while (good.has(day(cursor))) {
    n++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return n;
}

/** Median and longest run time in minutes, over finished runs. */
export function runMinutes(runs: RunRow[]): { median: number; max: number } | null {
  const mins = runs
    .filter((r) => r.finishedAt)
    .map((r) => (r.finishedAt!.getTime() - r.startedAt.getTime()) / 60_000)
    .sort((a, b) => a - b);
  if (mins.length === 0) return null;
  const mid = Math.floor(mins.length / 2);
  return { median: mins.length % 2 ? mins[mid] : (mins[mid - 1] + mins[mid]) / 2, max: mins[mins.length - 1] };
}

export type CountRow = RunRow & { jobsNew: number; jobsClosed: number; jobsExpired: number };

/**
 * New and closed jobs per day over the last `window` days. Divides by the time
 * between runs, so a second run the same day does not count as a day. The
 * window's first run only marks the start: what it found built up before it.
 */
export function jobsPerDay(runs: CountRow[], window = 7): { added: number; closed: number; days: number } | null {
  const good = runs
    .filter((r) => r.status === "ok" || r.status === "partial")
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const last = good.at(-1);
  if (!last) return null;
  // An hour of slack: a daily run does not start on the same second each day.
  const cutoff = last.startedAt.getTime() - window * 86_400_000 - 3_600_000;
  const first = good.find((r) => r.startedAt.getTime() >= cutoff)!;
  const days = (last.startedAt.getTime() - first.startedAt.getTime()) / 86_400_000;
  if (days === 0) return null;
  // Failed runs in between still wrote their rows.
  const counted = runs.filter((r) => r.startedAt > first.startedAt && r.startedAt <= last.startedAt);
  const perDay = (n: (r: CountRow) => number) => counted.reduce((total, r) => total + n(r), 0) / days;
  return { added: perDay((r) => r.jobsNew), closed: perDay((r) => r.jobsClosed + r.jobsExpired), days };
}
