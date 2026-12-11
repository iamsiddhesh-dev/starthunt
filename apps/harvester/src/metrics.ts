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
