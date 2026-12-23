// Turns the records Langfuse holds back into the numbers we report.
//
// An observation is either a request (named after its kind) or one attempt
// under it (type GENERATION), as langfuse.ts wrote them.

export interface Observation {
  type: string;
  name: string;
  startTime: string;
  endTime: string | null;
  metadata?: Record<string, unknown> | null;
}

/** Nearest rank: the value that `p` percent of the values do not exceed. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const duration = (o: Observation) => (o.endTime ? Date.parse(o.endTime) - Date.parse(o.startTime) : 0);

export function summarizeRequests(observations: Observation[]) {
  const byKind = new Map<string, Observation[]>();
  for (const o of observations) {
    if (o.type === "GENERATION") continue;
    byKind.set(o.name, [...(byKind.get(o.name) ?? []), o]);
  }
  return [...byKind].map(([kind, rows]) => {
    const times = rows.map((r) => num(r.metadata?.durationMs) || duration(r));
    const calls = rows.reduce((a, r) => a + num(r.metadata?.calls), 0);
    const failedOver = rows.reduce((a, r) => a + num(r.metadata?.failedOver), 0);
    return {
      kind,
      requests: rows.length,
      errors: rows.filter((r) => r.metadata?.outcome === "error").length,
      requestsWithFailover: rows.filter((r) => num(r.metadata?.failedOver) > 0).length,
      calls,
      failedOver,
      failoverRate: calls ? failedOver / calls : null,
      backup: rows.reduce((a, r) => a + num(r.metadata?.backup), 0),
      p50Ms: percentile(times, 50),
      p95Ms: percentile(times, 95),
    };
  });
}

export function summarizeAttempts(observations: Observation[]) {
  const byModel = new Map<string, Observation[]>();
  for (const o of observations) {
    if (o.type !== "GENERATION") continue;
    const key = `${o.name} ${String(o.metadata?.provider ?? "?")}`;
    byModel.set(key, [...(byModel.get(key) ?? []), o]);
  }
  return [...byModel].sort(([a], [b]) => a.localeCompare(b)).map(([key, rows]) => {
    const ok = rows.filter((r) => r.metadata?.outcome === "ok").map(duration);
    const failed: Record<string, number> = {};
    for (const r of rows) {
      const outcome = String(r.metadata?.outcome ?? "?");
      if (outcome !== "ok") failed[outcome] = (failed[outcome] ?? 0) + 1;
    }
    return {
      key,
      attempts: rows.length,
      ok: ok.length,
      failed,
      p50Ms: percentile(ok, 50),
      p95Ms: percentile(ok, 95),
      maxMs: ok.length ? Math.max(...ok) : null,
      // Streamed calls only: the wait for the first word or tool call.
      firstP50Ms: percentile(
        rows.filter((r) => r.metadata?.outcome === "ok" && r.metadata.firstMs !== undefined).map((r) => num(r.metadata?.firstMs)),
        50,
      ),
    };
  });
}
