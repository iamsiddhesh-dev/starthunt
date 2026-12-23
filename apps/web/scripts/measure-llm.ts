// Failover rate and turn time, from the records in Langfuse.
//
//   pnpm --filter web measure:llm                  the last 7 days, production
//   pnpm --filter web measure:llm -- --days 1
//   pnpm --filter web measure:llm -- --environment local
//
// Needs LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL.
// Read-only. The free plan keeps 30 days.

import { summarizeAttempts, summarizeRequests, type Observation } from "@starthunt/llm/measure";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};

async function fetchObservations(days: number, environment: string): Promise<Observation[]> {
  const { LANGFUSE_PUBLIC_KEY: pk, LANGFUSE_SECRET_KEY: sk } = process.env;
  const base = process.env.LANGFUSE_BASE_URL ?? "https://cloud.langfuse.com";
  if (!pk || !sk) throw new Error("Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY in apps/web/.env.");

  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
  const all: Observation[] = [];
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({
      fromStartTime: from.toISOString(),
      toStartTime: to.toISOString(),
      environment,
      fields: "core,basic,metadata",
      limit: "1000",
      ...(cursor ? { cursor } : {}),
    });
    const res = await fetch(`${base}/api/public/v2/observations?${query}`, {
      headers: { authorization: `Basic ${Buffer.from(`${pk}:${sk}`).toString("base64")}` },
    });
    if (!res.ok) throw new Error(`Langfuse ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const page = (await res.json()) as { data: Observation[]; meta?: { cursor?: string | null } };
    all.push(...page.data);
    cursor = page.meta?.cursor ?? undefined;
  } while (cursor);
  return all;
}

const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)}s`);

async function main() {
  const days = Number(arg("--days", "7"));
  const environment = arg("--environment", "production");
  const observations = await fetchObservations(days, environment);
  console.log(`${observations.length} records, last ${days} day(s), environment ${environment}\n`);

  console.log("request          count  errors  with failover  model calls  failed over  by backup   p50     p95");
  for (const r of summarizeRequests(observations)) {
    const rate = r.failoverRate === null ? "-" : `${(r.failoverRate * 100).toFixed(1)}%`;
    console.log(
      `${r.kind.padEnd(15)} ${String(r.requests).padStart(6)} ${String(r.errors).padStart(7)} ${String(r.requestsWithFailover).padStart(14)} ${String(r.calls).padStart(12)} ${rate.padStart(12)} ${String(r.backup).padStart(10)} ${seconds(r.p50Ms).padStart(6)} ${seconds(r.p95Ms).padStart(7)}`,
    );
  }

  console.log("\ntask and provider              tries    ok     p50     p95     max  first  failed");
  for (const a of summarizeAttempts(observations)) {
    const failed = Object.entries(a.failed).map(([k, v]) => `${k} ${v}`).join(", ");
    console.log(
      `${a.key.padEnd(30)} ${String(a.attempts).padStart(5)} ${String(a.ok).padStart(5)} ${seconds(a.p50Ms).padStart(7)} ${seconds(a.p95Ms).padStart(7)} ${seconds(a.maxMs).padStart(7)} ${seconds(a.firstP50Ms).padStart(6)}  ${failed}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
