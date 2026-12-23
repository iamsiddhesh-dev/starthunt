// How many turns are lost when the server dies in the middle of one.
//
//   pnpm --filter web build && pnpm --filter web measure:crash -- --label after
//   ... -- --label before --old --app <a checkout of the old code>/apps/web
//
// Starts the production build with stand-in models (lib/stub-models.mjs), and as
// one new anonymous visitor with a made-up resume: sends a turn, kills the
// server at a set moment, starts it again and loads the thread the way the page
// would. 10 chat turns and 10 searches, no model calls. It writes to the
// database in DATABASE_URL and deletes the account afterwards.
//
// A turn is lost when their message is gone, when cards they saw are gone, or
// when there is neither a reply nor a notice that one is missing. --old says the
// page under test shows no notice.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { emptyThread, reduceThread, UNANSWERED, type StoredMessage } from "@/components/chat/thread";
import { Session } from "./lib/session";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
};
const label = arg("--label", "run");
const appDir = resolve(arg("--app", process.cwd()));
const oldPage = process.argv.includes("--old");
const PORT = 3100;
const base = `http://localhost:${PORT}`;

/** Milliseconds after sending, or so long after the job cards arrived. */
type Moment = { at: number } | { afterCards: number };
const CHAT_KILLS: Moment[] = [400, 800, 1200, 1700, 2200, 2700, 3200, 3700, 4200, 4700].map((at) => ({ at }));
const SEARCH_KILLS: Moment[] = [
  ...[500, 1000, 1700, 2400, 3100, 3800, 4500].map((at) => ({ at })),
  ...[0, 20, 100].map((afterCards) => ({ afterCards })),
];
const ROLES = ["backend", "frontend", "full-stack", "data", "any"];
const PLACES = ["local", "remote"];

const session = new Session(base);
const sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function start(): Promise<ChildProcess> {
  const stub = pathToFileURL(join(process.cwd(), "scripts", "lib", "stub-models.mjs")).href;
  const server = spawn(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], {
    cwd: appDir,
    stdio: "ignore",
    env: {
      ...process.env,
      NODE_OPTIONS: `--import=${stub}`,
      QUOTA_ANON_CHAT_TURNS: "200",
      QUOTA_ANON_SEARCHES: "100",
      QUOTA_ANON_TOKENS: "1000000",
      // Stand-in calls are not worth a trace or an error report.
      LANGFUSE_PUBLIC_KEY: "",
      LANGFUSE_SECRET_KEY: "",
      NEXT_PUBLIC_SENTRY_DSN: "",
    },
  });
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    const up = await session.fetch("/api/usage").then((r) => r.ok, () => false);
    if (up) {
      // Loads the chat route, so the first turn is not also timing that.
      await session.fetch("/api/chat").catch(() => {});
      return server;
    }
  }
  throw new Error("The server did not come up.");
}

function kill(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null) return Promise.resolve();
  const gone = new Promise<void>((r) => server.once("exit", () => r()));
  if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  else server.kill("SIGKILL");
  return gone;
}

interface Seen {
  conversationId?: string;
  cards: boolean;
  text: string;
  ended: boolean;
}

/** Send a turn, kill the server at `moment`, and say what reached the browser. */
async function sendAndKill(server: ChildProcess, message: string, moment: Moment): Promise<Seen> {
  const seen: Seen = { cards: false, text: "", ended: false };
  let killed: Promise<void> | undefined;
  const die = () => (killed ??= kill(server));
  const timer = "at" in moment ? setTimeout(die, moment.at) : undefined;
  try {
    const res = await session.fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
    });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines.filter(Boolean)) {
        const e = JSON.parse(line);
        if (e.type === "conversation") seen.conversationId = e.conversationId;
        if (e.type === "text-delta") seen.text += e.delta;
        if (e.type === "text-drop") seen.text = "";
        if (e.type === "text") [seen.text, seen.ended] = [e.message, true];
        if (e.type === "error") seen.ended = true;
        if (e.type === "jobs" && e.jobs?.length) {
          seen.cards = true;
          if ("afterCards" in moment) setTimeout(die, moment.afterCards);
        }
      }
    }
  } catch {
    // The connection dies with the server.
  }
  clearTimeout(timer);
  await die();
  return seen;
}

/** Load the thread as the page does after a reload, and judge what is there. */
async function reload(message: string, seen: Seen) {
  const list = (await (await session.fetch("/api/conversations")).json()) as { conversations: { id: string }[] };
  const id = seen.conversationId ?? list.conversations[0]?.id;
  let messages: StoredMessage[] = [];
  let running: { text: string; step: string | null } | null = null;
  if (id) {
    // A dead turn is settled 75 s after it began. Age it instead of waiting.
    const [{ table }] = await sql`select to_regclass('public.chat_turns') as table`;
    if (table) await sql`update chat_turns set started_at = now() - interval '80 seconds' where conversation_id = ${id}`;
    ({ messages, running = null } = await (await session.fetch(`/api/conversations/${id}`)).json());
  }
  const sent = messages.findLastIndex((m) => m.role === "user" && m.text === message);
  const after = sent < 0 ? [] : messages.slice(sent + 1);
  const reply = after.filter((m) => m.kind === "text").map((m) => m.text).join("");

  const received = sent >= 0;
  const cardsLost = seen.cards && !after.some((m) => m.kind === "jobs" && m.jobs?.length);
  // Asked of the page's own code: does it say that a reply is missing?
  const page = reduceThread(emptyThread, { type: "loaded", messages, running });
  const notice = !oldPage && received && page.messages.at(-1)?.text === UNANSWERED;
  return {
    received,
    cardsSeen: seen.cards,
    cardsLost,
    answered: reply !== "",
    notice,
    charsSeen: seen.text.length,
    charsBehind: Math.max(0, seen.text.length - reply.length),
    finishedFirst: seen.ended,
    lost: !received || cardsLost || (reply === "" && !notice) || !!running,
  };
}

async function upload() {
  const form = new FormData();
  const text = readFileSync(join(process.cwd(), "scripts", "fixtures", "synthetic-resume.txt"));
  form.set("resume", new File([text], "aarav-mehta-resume.txt", { type: "text/plain" }));
  const res = await session.fetch("/api/profile", { method: "POST", body: form });
  if (!res.ok) throw new Error(`/api/profile ${res.status}: ${await res.text()}`);
}

async function main() {
  let server = await start();
  const rows: ({ turn: number; kind: string; moment: Moment } & Awaited<ReturnType<typeof reload>>)[] = [];
  try {
    await upload();
    const plan = [
      ...CHAT_KILLS.map((moment) => ({ kind: "chat", moment })),
      ...SEARCH_KILLS.map((moment) => ({ kind: "search", moment })),
    ];
    for (const [i, { kind, moment }] of plan.entries()) {
      const message =
        kind === "chat"
          ? `what should i work on next? (${i + 1})`
          : `find me ${ROLES[i % ROLES.length]} roles, ${PLACES[Math.floor(i / ROLES.length) % PLACES.length]} (${i + 1})`;
      const seen = await sendAndKill(server, message, moment);
      server = await start();
      const row = { turn: i + 1, kind, moment, ...(await reload(message, seen)) };
      rows.push(row);
      console.log(
        `${String(row.turn).padStart(2)} ${kind.padEnd(6)} ${JSON.stringify(moment).padEnd(17)} ` +
          `${row.lost ? "LOST" : "kept"}  received=${row.received} cards=${row.cardsSeen}/${row.cardsLost ? "gone" : "ok"} ` +
          `answered=${row.answered} notice=${row.notice} behind=${row.charsBehind}${row.finishedFirst ? " (had finished)" : ""}`,
      );
    }
  } finally {
    console.log(`account cleanup: ${await session.deleteAccount()}`);
    await kill(server);
    await sql.end();
  }

  const lost = rows.filter((r) => r.lost).length;
  const cut = rows.filter((r) => !r.finishedFirst);
  console.log(`\nlost: ${lost} of ${rows.length} (${cut.length} kills landed before the turn had ended)`);
  console.log(`cards seen then gone: ${rows.filter((r) => r.cardsLost).length} of ${rows.filter((r) => r.cardsSeen).length}`);
  console.log(`most characters seen and not kept: ${Math.max(...rows.map((r) => r.charsBehind))}`);

  const dir = join(process.cwd(), "scripts", "results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `crash-${label}.json`);
  writeFileSync(file, JSON.stringify({ label, measuredAt: new Date().toISOString(), oldPage, rows }, null, 2) + "\n");
  console.log(`saved ${file}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
