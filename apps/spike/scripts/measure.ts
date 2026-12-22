// Sends turns to the spike Worker one at a time and reads each one's CPU time
// from `wrangler tail`, and its subrequests from the Worker's own log line.
//
//   pnpm --filter spike measure -- --n 100
//   pnpm --filter spike measure -- --local --n 3          against wrangler dev, no CPU times
//   pnpm --filter spike measure -- --only search --live --n 5
//
// Writes the samples to scripts/results/.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { sql } from "drizzle-orm";
import { createDb } from "@starthunt/db";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values: args } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    n: { type: "string", default: "100" },
    local: { type: "boolean", default: false },
    live: { type: "boolean", default: false },
    only: { type: "string" },
  },
});

const state = JSON.parse(readFileSync(join(root, ".spike.json"), "utf8")) as { url?: string; token: string; userId?: string; cookies?: Record<string, string> };
const base = args.local ? "http://localhost:8787" : state.url;
if (!base) throw new Error("No Worker URL. Run the setup script first.");
const save = () => writeFileSync(join(root, ".spike.json"), JSON.stringify(state, null, 2));
const db = createDb(process.env.DATABASE_URL!, { max: 1 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- wrangler tail ---------------------------------------------------------

interface TailEvent {
  cpuTime?: number;
  wallTime?: number;
  outcome: string;
  logs: Array<{ message: unknown[] }>;
  exceptions: Array<{ message: string }>;
  event?: { request?: { headers?: Record<string, string> } };
}

const events = new Map<string, TailEvent>();
let tail: ChildProcess | undefined;

// The tail prints one indented JSON object after another.
function readTail(chunk: string, buffer: { text: string }) {
  buffer.text += chunk;
  for (;;) {
    const start = buffer.text.indexOf("{");
    const end = buffer.text.search(/^\}/m);
    if (start < 0 || end < 0) return;
    const json = buffer.text.slice(start, end + 1);
    buffer.text = buffer.text.slice(end + 1);
    try {
      const e = JSON.parse(json) as TailEvent;
      const run = e.event?.request?.headers?.["x-spike-run"];
      if (run) events.set(run, e);
    } catch {
      // Not an event.
    }
  }
}

async function startTail() {
  const wrangler = join(root, "node_modules/wrangler/bin/wrangler.js");
  const env: NodeJS.ProcessEnv = { ...process.env, WRANGLER_HIDE_BANNER: "true" };
  // The token and account in apps/web/.env are for Workers AI, not for wrangler.
  delete env.CLOUDFLARE_ACCOUNT_ID;
  delete env.CLOUDFLARE_API_TOKEN;
  tail = spawn(process.execPath, [wrangler, "tail", "starthunt-spike", "--format", "json"], { cwd: root, env });
  const buffer = { text: "" };
  tail.stdout!.setEncoding("utf8").on("data", (c: string) => readTail(c, buffer));
  tail.stderr!.on("data", (c) => process.stderr.write(c));
  await sleep(8000);
}

// --- requests --------------------------------------------------------------

const jar = state.cookies ?? {};

async function send(path: string, options: { body?: unknown; stub?: boolean; langfuse?: boolean; run?: string } = {}) {
  const started = Date.now();
  const res = await fetch(base + path, {
    method: options.body ? "POST" : "GET",
    headers: {
      "x-spike-token": state.token,
      "x-spike-run": options.run ?? "setup",
      "x-spike-stub": options.stub ? "1" : "0",
      "x-spike-langfuse": options.langfuse === false ? "off" : "on",
      "content-type": "application/json",
      cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const at = pair.indexOf("=");
    const value = pair.slice(at + 1);
    if (value) jar[pair.slice(0, at)] = value;
    else delete jar[pair.slice(0, at)];
  }
  const text = await res.text();
  return { status: res.status, text, ms: Date.now() - started };
}

// --- the spike user ----------------------------------------------------------

async function seed() {
  const res = await send("/api/usage");
  if (res.status !== 200) throw new Error(`/api/usage answered ${res.status}: ${res.text.slice(0, 500)}`);
  state.userId = jar.sh_uid ?? state.userId;
  state.cookies = jar;
  save();
  if (!state.userId) throw new Error("No sh_uid cookie came back.");

  const [have] = await db.execute(sql`select 1 from profiles where user_id = ${state.userId}`);
  if (have) return;
  const golden = JSON.parse(readFileSync(join(root, "../web/eval/golden/profiles.json"), "utf8")) as Array<{
    resumeFacts: { name: string; seniority: string; skills: string[]; projects: unknown[] };
    embeddingText: string;
  }>;
  const [p] = golden;
  const res2 = await fetch("https://api.cohere.com/v2/embed", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.COHERE_API_KEY}` },
    body: JSON.stringify({
      model: process.env.COHERE_MODEL || "embed-v4.0",
      texts: [p.embeddingText],
      input_type: "search_query",
      output_dimension: 1024,
      embedding_types: ["float"],
    }),
  });
  if (!res2.ok) throw new Error(`Cohere ${res2.status}`);
  const vector = ((await res2.json()) as { embeddings: { float: number[][] } }).embeddings.float[0];
  await db.execute(sql`
    insert into profiles (user_id, name, resume_facts, skills, projects, seniority, embedding)
    values (${state.userId}, ${p.resumeFacts.name}, ${JSON.stringify(p.resumeFacts)}::jsonb,
      array(select json_array_elements_text(${JSON.stringify(p.resumeFacts.skills)}::json)),
      ${JSON.stringify(p.resumeFacts.projects)}::jsonb, ${p.resumeFacts.seniority}, ${JSON.stringify(vector)}::vector)
  `);
}

// So every search does the whole work and none is refused. The spike user's rows only.
async function reset() {
  await db.execute(sql`delete from llm_cache where user_id = ${state.userId}`);
  await db.execute(sql`delete from usage_counters where user_id = ${state.userId}`);
}

// --- scenarios ---------------------------------------------------------------

interface Sample {
  cpu?: number;
  wall?: number;
  ms: number;
  outcome?: string;
  fetches: Record<string, number>;
  subrequests: number;
  queries: number;
  problem?: string;
}

const SCENARIOS = {
  // To see where the time goes: the Worker doing nothing, then only queries.
  noop: { path: "/probe/db?n=0", message: undefined, langfuse: true, reset: false },
  "db-1": { path: "/probe/db?n=1", message: undefined, langfuse: true, reset: false },
  "db-11": { path: "/probe/db?n=11", message: undefined, langfuse: true, reset: false },
  "db-30": { path: "/probe/db?n=30", message: undefined, langfuse: true, reset: false },
  usage: { path: "/api/usage", message: undefined, langfuse: true, reset: false },
  hi: { path: "/api/chat", message: "hi there", langfuse: true, reset: true },
  search: { path: "/api/chat", message: "find me full-stack roles", langfuse: true, reset: true },
  "search-no-langfuse": { path: "/api/chat", message: "find me full-stack roles", langfuse: false, reset: true },
} as const;

type Name = keyof typeof SCENARIOS;

async function sample(name: Name, i: number): Promise<Sample> {
  const s = SCENARIOS[name];
  if (s.reset) await reset();
  const run = `${name}-${i}-${Date.now()}`;
  const res = await send(s.path, {
    run,
    stub: !args.live,
    langfuse: s.langfuse,
    body: s.message ? { message: s.message } : undefined,
  });
  let problem = res.status === 200 ? undefined : `status ${res.status}: ${res.text.slice(0, 200)}`;
  if (!problem && s.path === "/api/chat") {
    const types = res.text.split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { type: string }).type);
    // A turn that failed early looks cheap, so it does not count.
    if (types.includes("error") || !types.includes("text")) problem = `events ${types.join(",")}: ${res.text.slice(-200)}`;
    else if (s.message.startsWith("find") && !types.includes("jobs")) problem = "no job cards";
  }

  let event: TailEvent | undefined;
  if (!args.local) {
    for (let waited = 0; waited < 20_000 && !(event = events.get(run)); waited += 250) await sleep(250);
  }
  const line = event?.logs.flatMap((l) => l.message).find((m) => typeof m === "string" && m.startsWith("[spike] "));
  const counts = line
    ? (JSON.parse((line as string).slice(8)) as { fetches: Record<string, number>; queries: number; errors: string[] })
    : { fetches: {}, queries: 0, errors: [] };
  if (!problem && counts.errors.length) problem = `reported: ${counts.errors.join(" | ")}`;
  if (!args.local && !event) problem ??= "no tail event";
  return {
    cpu: event?.cpuTime,
    wall: event?.wallTime,
    ms: res.ms,
    outcome: event?.outcome,
    fetches: counts.fetches,
    subrequests: Object.values(counts.fetches).reduce((a, b) => a + b, 0),
    queries: counts.queries,
    problem,
  };
}

const at = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
const spread = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? { p50: at(s, 50), p95: at(s, 95), p99: at(s, 99), max: s[s.length - 1] } : undefined;
};

async function main() {
  if (!args.local) await startTail();
  await seed();
  for (let waited = 0; !args.local && waited < 10_000 && !events.get("setup"); waited += 250) await sleep(250);
  console.log("first request (cold start):", events.get("setup")?.cpuTime, "ms CPU");
  const names = (args.only ? args.only.split(",") : Object.keys(SCENARIOS)) as Name[];
  const out: Record<string, unknown> = {};
  for (const name of names) {
    const samples: Sample[] = [];
    for (let i = 0; i < Number(args.n); i++) {
      samples.push(await sample(name, i));
      // The free Groq allowance is per minute, so real turns are spaced out.
      if (args.live) await sleep(65_000);
    }
    const good = samples.filter((s) => !s.problem);
    const summary = {
      sent: samples.length,
      good: good.length,
      outcomes: samples.reduce<Record<string, number>>((m, s) => ((m[s.outcome ?? "?"] = (m[s.outcome ?? "?"] ?? 0) + 1), m), {}),
      cpuMs: spread(good.flatMap((s) => (s.cpu === undefined ? [] : [s.cpu]))),
      wallMs: spread(good.map((s) => s.ms)),
      subrequests: spread(good.map((s) => s.subrequests)),
      queries: spread(good.map((s) => s.queries)),
      fetches: good.at(-1)?.fetches,
      problems: [...new Set(samples.flatMap((s) => (s.problem ? [s.problem] : [])))].slice(0, 5),
    };
    console.log(name, JSON.stringify(summary, null, 2));
    out[name] = { summary, samples };
  }
  state.cookies = jar;
  save();
  mkdirSync(join(root, "scripts/results"), { recursive: true });
  const file = join(root, "scripts/results", `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}${args.live ? "-live" : ""}${args.local ? "-local" : ""}.json`);
  writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(file);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    tail?.kill();
    process.exit();
  });
