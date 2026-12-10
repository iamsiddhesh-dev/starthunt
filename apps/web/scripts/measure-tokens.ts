// Where a new user's tokens go: resume upload, a "hi", and a job search.
//
// Two modes, because they answer different questions:
//
//   npm run measure:tokens
//     OFFLINE and free. Counts the exact prompts the app builds (the real
//     builders, imported, never copied) with gpt-oss's own tokenizer
//     (o200k_harmony). CALCULATED numbers: input only, one model call each, and
//     the tool and schema counts are approximate because the provider renders
//     them in its own format. Safe to run anywhere, including CI.
//
//   npm run measure:tokens -- --live [--base-url http://localhost:3000]
//     MEASURED numbers, from the usage the SDK returns on every call. Needs the
//     dev server started with `npm run dev:measure`, which sets LLM_USAGE_LOG
//     so the server writes one JSONL line per model call (lib/llm/usage.ts).
//     Runs the journey a new visitor takes, as a fresh anonymous user over HTTP:
//       1. "hi"
//       2. resume upload (scripts/fixtures/synthetic-resume.txt, a made-up
//          person) plus the narration turn the browser sends after it
//       3. a search request
//     then deletes the throwaway account. Spends real tokens (~30k before the
//     1a cuts), so run it on a test key, not the production one.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encode } from "gpt-tokenizer/encoding/o200k_harmony";
import { z } from "zod";
import { buildSystemPrompt, buildTools, type ToolContext, type ToolGate } from "@/lib/chat/agent";
import { uploadNarration } from "@/lib/chat/narration";
import { rerankPrompt, rerankSchema, type MatchProfile, type Ranked } from "@/lib/agent/match";
import {
  buildExtractionPrompt,
  buildHardeningPrompt,
  resumeFactsSchema,
  type ResumeFacts,
} from "@/lib/profile/resume";
import type { LlmCallUsage } from "@/lib/llm/usage";

const FIXTURES = join(process.cwd(), "scripts", "fixtures");
export const USAGE_LOG = join(process.cwd(), ".next", "llm-usage.jsonl");

const tokens = (text: string) => encode(text).length;
const pad = (v: string | number, n = 7) => String(v).padStart(n);

// ---------------------------------------------------------------------------
// Offline
// ---------------------------------------------------------------------------

const ctx: ToolContext = {
  userId: "00000000-0000-0000-0000-000000000000",
  emit: () => {},
  collectedJobs: [],
  sentMemeThisTurn: false,
  recentMemeIds: [],
  isAnonymous: true,
};

// What a provider receives for the tools: name, description, JSON schema.
function toolTokens(gate: ToolGate): { count: number; names: string[] } {
  const tools = buildTools(ctx, gate);
  const payload = Object.entries(tools).map(([name, t]) => ({
    name,
    description: (t as { description?: string }).description ?? "",
    parameters: z.toJSONSchema((t as { inputSchema: z.ZodType }).inputSchema),
  }));
  return { count: tokens(JSON.stringify(payload)), names: Object.keys(tools) };
}

function syntheticProfile(facts: ResumeFacts): MatchProfile {
  return {
    name: facts.name,
    seniority: facts.seniority,
    yearsExperience: facts.yearsOfExperience,
    isCurrentStudent: facts.isCurrentStudent,
    location: facts.location,
    skills: facts.skills,
    projects: facts.projects.map((p) => ({ ...p, source: "resume" })),
    experience: facts.experience.map((e) => ({ ...e })),
    embedding: [],
    summaryText: facts.education.map((e) => `Education: ${e.degree}, ${e.institution} (${e.graduationYear})`).join("\n"),
  };
}

// Eight jobs with full-length descriptions. The rerank cuts each description to
// a fixed length, so the filler wording does not matter, only that it is long.
function syntheticBatch(): Ranked[] {
  const filler =
    "We are a seed-stage startup building developer tools for payments teams. You will own backend services in TypeScript and Node.js on PostgreSQL, design APIs used by our customers, and work directly with the founders on product decisions. We value people who ship, write tests and care about reliability. Nice to have: experience with queues, Redis, AWS and observability. We offer meaningful equity, a remote-friendly culture and a small team where your work is visible from day one. ".repeat(2);
  return Array.from({ length: 8 }, (_, i) => ({
    vectorScore: 0.5,
    cand: {
      jobId: `job-${i}`,
      title: "Backend Engineer",
      description: filler,
      location: "Bengaluru, India",
      isRemote: i % 2 === 0,
      salaryMin: null,
      salaryMax: null,
      applyUrl: null,
      source: "greenhouse",
      companyName: `Company ${i + 1}`,
      teamSize: 25,
      ycBatch: null,
    },
  }));
}

function offline() {
  console.log("OFFLINE: calculated with the o200k_harmony tokenizer. Input tokens of ONE call each.\n");

  console.log("Chat: sent again on every step of a turn");
  const gates: [string, ToolGate][] = [
    ["new user (no profile)", { canSearch: false, hasSearched: false }],
    ["has profile, no search yet", { canSearch: true, hasSearched: false }],
    ["has searched", { canSearch: true, hasSearched: true }],
  ];
  for (const [label, gate] of gates) {
    const system = tokens(buildSystemPrompt(buildTools(ctx, gate), gate));
    const tools = toolTokens(gate);
    console.log(
      `  ${label.padEnd(28)} system ${pad(system, 5)}  tools ${pad(tools.count, 5)} (${tools.names.length})  = ${pad(system + tools.count, 5)} per step`,
    );
  }

  const resume = readFileSync(join(FIXTURES, "synthetic-resume.txt"), "utf8");
  const facts = JSON.parse(readFileSync(join(FIXTURES, "synthetic-facts.json"), "utf8")) as ResumeFacts;
  const factsSchema = tokens(JSON.stringify(z.toJSONSchema(resumeFactsSchema)));
  console.log("\nResume upload (synthetic resume)");
  console.log(`  extraction prompt     ${pad(tokens(buildExtractionPrompt(resume)), 5)}  + schema ${factsSchema}`);
  console.log(`  hardening prompt      ${pad(tokens(buildHardeningPrompt(resume, facts)), 5)}  + schema ${factsSchema}`);

  const schema = tokens(JSON.stringify(z.toJSONSchema(rerankSchema)));
  console.log("\nRe-rank, one batch of 8 jobs (synthetic profile)");
  console.log(`  prompt                ${pad(tokens(rerankPrompt(syntheticProfile(facts), syntheticBatch())), 5)}  + schema ${schema}`);
  console.log("\nOutput tokens (including hidden reasoning) can only be measured: use --live.");
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

// Just enough of a cookie jar to stay one anonymous user across requests.
class Session {
  private cookies = new Map<string, string>();
  constructor(private base: string) {}

  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookies.size) {
      headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }
    const res = await fetch(this.base + path, { ...init, headers, redirect: "manual" });
    for (const raw of res.headers.getSetCookie()) {
      const [pair] = raw.split(";");
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(raw) || value === "") this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }
}

interface TurnOutcome {
  texts: string[];
  jobs: number;
  errors: string[];
}

let conversationId: string | null = null;

async function chat(s: Session, message: string, displayText?: string): Promise<TurnOutcome> {
  const res = await s.fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ conversationId, message, ...(displayText ? { displayText } : {}) }),
  });
  if (!res.ok) throw new Error(`/api/chat ${res.status}: ${await res.text()}`);
  const out: TurnOutcome = { texts: [], jobs: 0, errors: [] };
  for (const line of (await res.text()).split("\n")) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { type: string; message?: string; jobs?: unknown[]; conversationId?: string };
    if (e.type === "conversation" && e.conversationId) conversationId = e.conversationId;
    if (e.type === "text" && e.message) out.texts.push(e.message);
    if (e.type === "jobs") out.jobs += e.jobs?.length ?? 0;
    if (e.type === "error" && e.message) out.errors.push(e.message);
  }
  return out;
}

function readUsageSince(since: string): (LlmCallUsage & { at: string })[] {
  if (!existsSync(USAGE_LOG)) return [];
  return readFileSync(USAGE_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as LlmCallUsage & { at: string })
    .filter((u) => u.at >= since);
}

interface StageRow {
  stage: string;
  calls: (LlmCallUsage & { at: string })[];
}

async function stage(rows: StageRow[], name: string, fn: () => Promise<void>) {
  const since = new Date().toISOString();
  await fn();
  // The server appends after the response body is done; give the file a moment.
  await new Promise((r) => setTimeout(r, 500));
  const until = new Date().toISOString();
  rows.push({ stage: name, calls: readUsageSince(since).filter((u) => u.at <= until) });
}

function sum(calls: LlmCallUsage[]) {
  return calls.reduce(
    (a, c) => ({
      calls: a.calls + 1,
      input: a.input + c.input,
      cached: a.cached + c.cached,
      output: a.output + c.output,
      reasoning: a.reasoning + c.reasoning,
    }),
    { calls: 0, input: 0, cached: 0, output: 0, reasoning: 0 },
  );
}

async function live(base: string) {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run --live with NODE_ENV=production.");
  const ping = await fetch(base + "/api/usage").catch(() => null);
  if (!ping) throw new Error(`No server at ${base}. Start it with: npm run dev:measure`);

  const s = new Session(base);
  const rows: StageRow[] = [];
  const outcome: Record<string, TurnOutcome> = {};

  await stage(rows, "hi", async () => {
    outcome.hi = await chat(s, "hi");
  });

  await stage(rows, "resume upload", async () => {
    const form = new FormData();
    const text = readFileSync(join(FIXTURES, "synthetic-resume.txt"));
    form.set("resume", new File([text], "aarav-mehta-resume.txt", { type: "text/plain" }));
    const res = await s.fetch("/api/profile", { method: "POST", body: form });
    const json = await res.json();
    if (!res.ok) throw new Error(`/api/profile ${res.status}: ${JSON.stringify(json)}`);
    (outcome as Record<string, unknown>).upload = json;
  });

  await stage(rows, "upload narration turn", async () => {
    const json = (outcome as Record<string, unknown>).upload as Record<string, unknown>;
    outcome.narration = await chat(s, uploadNarration("resume", { ...json, ok: true }), "📎 aarav-mehta-resume.txt");
  });

  await stage(rows, "search turn", async () => {
    outcome.search = await chat(
      s,
      "i'm in pune. remote or hybrid both fine, any company size, backend roles. go ahead and search now.",
    );
    // The agent may ask one more question first, as a person would.
    if (outcome.search.jobs === 0) {
      const second = await chat(s, "yes, search now please.");
      outcome.search = {
        texts: [...outcome.search.texts, ...second.texts],
        jobs: second.jobs,
        errors: [...outcome.search.errors, ...second.errors],
      };
    }
  });

  // Clean up the throwaway account and everything it wrote.
  const del = await s.fetch("/api/account", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ confirm: "delete everything" }),
  });
  console.log(`account cleanup: ${del.status}`);

  console.log("\nLIVE: measured from the usage the SDK returned on each call.\n");
  console.log(`${"stage".padEnd(24)}${pad("calls", 6)}${pad("input")}${pad("cached")}${pad("uncach")}${pad("output")}${pad("reason")}`);
  const all: LlmCallUsage[] = [];
  for (const r of rows) {
    const t = sum(r.calls);
    all.push(...r.calls);
    console.log(
      `${r.stage.padEnd(24)}${pad(t.calls, 6)}${pad(t.input)}${pad(t.cached)}${pad(t.input - t.cached)}${pad(t.output)}${pad(t.reasoning)}`,
    );
    for (const c of r.calls) {
      console.log(`    ${c.task.padEnd(18)} ${`${c.provider}/${c.model}`.padEnd(32)} in ${pad(c.input, 6)} cached ${pad(c.cached, 6)} out ${pad(c.output, 6)} reason ${pad(c.reasoning, 6)}`);
    }
  }
  const t = sum(all);
  console.log(
    `${"TOTAL".padEnd(24)}${pad(t.calls, 6)}${pad(t.input)}${pad(t.cached)}${pad(t.input - t.cached)}${pad(t.output)}${pad(t.reasoning)}`,
  );
  console.log(`\nall tokens: ${t.input + t.output}; counted against limits if cache is free: ${t.input - t.cached + t.output}`);

  // Groq's own view: per-day request limit and per-minute tokens left.
  const groq = all.filter((c) => c.provider === "groq");
  const limits = [...new Set(groq.map((c) => `${c.model}: ${c.limitRequestsDay ?? "?"} requests/day`))];
  if (limits.length) console.log(`groq limits seen: ${limits.join(", ")}`);

  console.log("\nwhat the user saw:");
  for (const [k, v] of Object.entries(outcome)) {
    if (k === "upload") continue;
    const o = v as TurnOutcome;
    console.log(`  ${k}: ${o.jobs} job cards; ${o.errors.length} errors; reply: ${(o.texts.at(-1) ?? "(none)").slice(0, 140)}`);
  }
}

const args = process.argv.slice(2);
const baseIdx = args.indexOf("--base-url");
const base = baseIdx >= 0 ? args[baseIdx + 1] : "http://localhost:3000";

(args.includes("--live") ? live(base) : Promise.resolve(offline()))
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
