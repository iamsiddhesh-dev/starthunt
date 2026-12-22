// How long a chat turn keeps the user waiting: until the screen changes, until
// the first search step, until the first word of the reply and until the end.
//
//   pnpm --filter web build && pnpm --filter web start:measure
//   pnpm --filter web measure:chat -- --label before
//
// Ten turns as one new anonymous visitor with a made-up resume, about 80k tokens
// of the key the server uses, so run it on a test key. The account is deleted
// afterwards. It reads the event stream from before and after replies were
// streamed, so the two can be compared.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { percentile } from "@starthunt/llm/measure";
import postgres from "postgres";
import { uploadNarration } from "@/lib/chat/narration";
import { Session } from "./lib/session";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};
const base = arg("--base-url", "http://localhost:3000");
const label = arg("--label", "run");
// Groq gives each model 8,000 tokens a minute, and back-to-back turns would be
// timing that limit instead of the app.
const gapMs = Number(arg("--gap", "45")) * 1000;

/** null stands for the resume upload and the turn the browser sends after it. */
const TURNS: (string | null)[] = [
  "hey, i'm aarav. help me find startup jobs",
  null,
  "what do you make of my profile so far?",
  "i'm in pune, remote or hybrid both fine, any company size, backend roles. search now.",
  "what stands out in the first one?",
  "how should i prep for a backend interview?",
  "ugh, got rejected again today",
  "now search full-stack roles too, remote only. go ahead.",
  "which of these would you apply to first, and why?",
  "thanks. what should i do next?",
];

interface Timing {
  turn: number;
  /** The first event the UI draws anything for. */
  firstVisibleMs: number | null;
  firstStepMs: number | null;
  firstWordMs: number | null;
  doneMs: number;
  jobs: number;
  failed: boolean;
}

let conversationId: string | null = null;

async function timedTurn(s: Session, turn: number, message: string, displayText?: string): Promise<Timing> {
  const started = performance.now();
  const since = () => Math.round(performance.now() - started);
  const res = await s.fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ conversationId, message, ...(displayText ? { displayText } : {}) }),
  });
  if (!res.ok || !res.body) throw new Error(`/api/chat ${res.status}: ${await res.text()}`);

  const out: Timing = { turn, firstVisibleMs: null, firstStepMs: null, firstWordMs: null, doneMs: 0, jobs: 0, failed: false };
  const decoder = new TextDecoder();
  let buffer = "";
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines.filter((l) => l.trim())) {
      const e = JSON.parse(line) as { type: string; jobs?: unknown[]; conversationId?: string };
      if (e.conversationId) conversationId = e.conversationId;
      // "status" was never drawn, so it does not count as something seen.
      if (["step", "text-delta", "text", "jobs", "meme", "error"].includes(e.type)) out.firstVisibleMs ??= since();
      if (e.type === "step") out.firstStepMs ??= since();
      if (e.type === "text-delta" || e.type === "text") out.firstWordMs ??= since();
      // Words the server took back were not the reply.
      if (e.type === "text-drop") out.firstWordMs = null;
      if (e.type === "jobs") out.jobs += e.jobs?.length ?? 0;
      if (e.type === "error") out.failed = true;
    }
  }
  out.doneMs = since();
  return out;
}

async function upload(s: Session): Promise<string> {
  const form = new FormData();
  const text = readFileSync(join(process.cwd(), "scripts", "fixtures", "synthetic-resume.txt"));
  form.set("resume", new File([text], "aarav-mehta-resume.txt", { type: "text/plain" }));
  const res = await s.fetch("/api/profile", { method: "POST", body: form });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`/api/profile ${res.status}: ${JSON.stringify(json)}`);
  // Without this the searches never run and the timings are of something else,
  // which happens when the resume could not be read (a provider limit).
  if (json.canSearch === false) throw new Error(`The resume did not give a searchable profile: ${JSON.stringify(json.notes)}`);
  return uploadNarration("resume", { ...json, ok: true });
}

const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)}s`);

function summary(name: string, rows: Timing[]) {
  console.log(`\n${name} (${rows.length} turns)         p50   slowest`);
  for (const key of ["firstVisibleMs", "firstStepMs", "firstWordMs", "doneMs"] as const) {
    const values = rows.map((r) => r[key]).filter((v): v is number => v !== null);
    console.log(`  ${key.padEnd(16)} ${seconds(percentile(values, 50)).padStart(7)} ${seconds(percentile(values, 100)).padStart(9)}`);
  }
}

// Postgres counts the rows written to each table. Nothing else writes to the
// running-turn table while this runs, so the difference is this run's saves.
async function turnWrites(): Promise<number | null> {
  if (!process.env.DATABASE_URL) return null;
  const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
  try {
    const [row] = await sql`
      select (n_tup_ins + n_tup_upd + n_tup_del)::int as writes from pg_stat_user_tables where relname = 'chat_turns'`;
    return row ? Number(row.writes) : null;
  } finally {
    await sql.end();
  }
}

async function main() {
  if (!(await fetch(base + "/api/usage").catch(() => null))) {
    throw new Error(`No server at ${base}. Start it with: pnpm --filter web start:measure`);
  }
  const s = new Session(base);
  const rows: Timing[] = [];
  const writesBefore = await turnWrites();
  try {
    for (const [i, message] of TURNS.entries()) {
      if (i) await new Promise((r) => setTimeout(r, gapMs));
      const row =
        message === null
          ? await timedTurn(s, i + 1, await upload(s), "📎 aarav-mehta-resume.txt")
          : await timedTurn(s, i + 1, message);
      rows.push(row);
      console.log(
        `turn ${String(row.turn).padStart(2)}  seen ${seconds(row.firstVisibleMs)}  step ${seconds(row.firstStepMs)}  word ${seconds(row.firstWordMs)}  done ${seconds(row.doneMs)}  cards ${row.jobs}${row.failed ? "  FAILED" : ""}`,
      );
    }
  } finally {
    console.log(`account cleanup: ${await s.deleteAccount()}`);
  }

  summary("all", rows);
  summary("searches that showed cards", rows.filter((r) => r.jobs > 0));

  // The counters are flushed a moment after the writes.
  await new Promise((r) => setTimeout(r, 2000));
  const writesAfter = await turnWrites();
  const writesPerTurn =
    writesBefore === null || writesAfter === null ? null : (writesAfter - writesBefore) / rows.length;
  if (writesPerTurn !== null) console.log(`\nrunning-turn rows written per turn: ${writesPerTurn.toFixed(1)}`);

  const dir = join(process.cwd(), "scripts", "results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `chat-${label}.json`);
  writeFileSync(file, JSON.stringify({ label, measuredAt: new Date().toISOString(), base, gapMs, writesPerTurn, rows }, null, 2) + "\n");
  console.log(`\nsaved ${file}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
