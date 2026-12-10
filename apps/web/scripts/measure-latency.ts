// p50/p95 latency of the read endpoints, as a visitor sees them.
//
//   npm run measure:latency                      # against production
//   npm run measure:latency -- http://localhost:3000
//
// GET only, so it spends no LLM quota. One cookie jar for the whole run, so it
// creates ONE anonymous account rather than one per request, and deletes that
// account when it is done.
//
// The region column comes from x-vercel-id ("edge::function::id"): the second
// part is where the function actually ran.

const BASE = (process.argv[2] ?? "https://starthunt-live.vercel.app").replace(/\/$/, "");
const SAMPLES = 50;
const WARMUPS = 3;

// "/" is statically prerendered, so it is the control: a function region change
// should not move it.
const ENDPOINTS = ["/", "/api/usage", "/api/account", "/api/applications", "/api/conversations", "/api/keys"];

const jar = new Map<string, string>();

async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
  const started = performance.now();
  const res = await fetch(BASE + path, { ...init, headers, redirect: "manual" });
  const body = await res.text(); // time to the last byte, not just the headers
  const ms = performance.now() - started;
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";")[0];
    const eq = pair.indexOf("=");
    const name = pair.slice(0, eq);
    const value = pair.slice(eq + 1);
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
  return { res, body, ms };
}

// Nearest-rank percentile.
const percentile = (sorted: number[], p: number) => sorted[Math.ceil((p / 100) * sorted.length) - 1];

function regionOf(vercelId: string | null): string {
  if (!vercelId) return "-";
  const parts = vercelId.split("::");
  return parts.length > 2 ? `${parts[0]} → ${parts[1]}` : `${parts[0]} (edge only)`;
}

async function main() {
  // Establishes the identity cookies before anything is timed.
  const first = await request("/api/usage");
  if (!first.res.ok) throw new Error(`GET /api/usage returned ${first.res.status}: ${first.body.slice(0, 200)}`);

  const rows: string[] = [];
  try {
    for (const path of ENDPOINTS) {
      for (let i = 0; i < WARMUPS; i++) await request(path);
      const times: number[] = [];
      const statuses = new Set<number>();
      let region = "-";
      for (let i = 0; i < SAMPLES; i++) {
        const { res, ms } = await request(path);
        times.push(ms);
        statuses.add(res.status);
        region = regionOf(res.headers.get("x-vercel-id"));
      }
      times.sort((a, b) => a - b);
      rows.push(
        `| \`${path}\` | ${Math.round(percentile(times, 50))} | ${Math.round(percentile(times, 95))} | ${[...statuses].join(",")} | ${region} |`,
      );
      console.error(`measured ${path}`);
    }
  } finally {
    const { res, body } = await request("/api/account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: "delete everything" }),
    });
    console.error(`throwaway account delete: ${res.status} ${body.slice(0, 200)}`);
  }

  console.log(`\n${BASE}, ${SAMPLES} sequential requests per path, ${new Date().toISOString()}\n`);
  console.log("| Path | p50 ms | p95 ms | Status | Edge → function |");
  console.log("|---|---|---|---|---|");
  console.log(rows.join("\n"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
