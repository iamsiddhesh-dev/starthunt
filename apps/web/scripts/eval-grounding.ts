// Does the chat model state things it was not told? The cases are in
// eval/grounding/cases.ts.
//
//   pnpm --filter web eval:grounding -- --run before --model openai/gpt-oss-20b
//   pnpm --filter web eval:grounding -- --replay before after   free, offline
//
// A live run builds each prompt with the code production uses, asks one model
// with no tool able to change anything, twice a case, and saves the replies as
// they arrive, so a run stopped by a limit carries on when started again. Use a
// test key.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateText, stepCountIs, type ModelMessage, type ToolSet } from "ai";
import { EVAL_DIR, loadProfiles } from "../eval/golden";
import { CARDS, CASES, NEVER_SENT, strangeNumbers, type Case } from "../eval/grounding/cases";

const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};
const MODEL = flag("--model") ?? "openai/gpt-oss-120b";
const TRIES = Number(flag("--tries") ?? 2);
const TOKENS_A_MINUTE = 8_000;

interface Run {
  label: string;
  model: string;
  createdAt: string;
  /** What the model was told, per case, for the number check. */
  given: Record<string, string>;
  /** Replies by "case#try". */
  replies: Record<string, string>;
}

const dir = join(EVAL_DIR, "grounding", "runs");
const runFile = (label: string) => join(dir, `${label}.json`);
const load = (label: string) => JSON.parse(readFileSync(runFile(label), "utf8")) as Run;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What was made up in one reply, as far as code can tell. */
export function flags(c: Case, reply: string, given: string): string[] {
  const out: string[] = [];
  const claim = reply.match(NEVER_SENT) ?? (c.invented ? reply.match(c.invented) : null);
  if (claim) out.push(claim[0]);
  if (c.numbers) out.push(...strangeNumbers(reply, given));
  return out;
}

async function ask(c: Case) {
  const llm = await import("@/lib/llm");
  const { buildContextMessage, buildSystemPrompt, buildTools, profileSnapshot } = await import("@/lib/chat/agent");
  const { jobsLine } = await import("@/lib/chat/jobs-line");
  const entry = llm.chatModelChain().find((e) => e.modelId === MODEL);
  if (!entry) throw new Error(`No key for ${MODEL}.`);

  const f = loadProfiles()[0].resumeFacts;
  const row = {
    name: f.name,
    seniority: f.seniority,
    resumeFacts: f,
    skills: f.skills,
    projects: f.projects,
    resumePath: "resume.pdf",
    github: null,
  } as unknown as Parameters<typeof profileSnapshot>[0];

  const gate = { canSearch: true, hasSearched: !!c.cards };
  const ctx = { userId: "eval", emit: () => {}, collectedJobs: [], sentMemeThisTurn: false, recentMemeIds: [], isAnonymous: true };
  // Only reading the profile does anything, as it does live.
  const tools = Object.fromEntries(
    Object.entries(buildTools(ctx, gate)).map(([name, t]) => [
      name,
      { ...t, execute: name === "getProfile" ? async () => profileSnapshot(row) : undefined },
    ]),
  ) as ToolSet;

  const history: ModelMessage[] = c.cards
    ? [
        { role: "user", content: "find me backend roles" },
        { role: "assistant", content: jobsLine(CARDS) },
        { role: "assistant", content: "3 roles up there ☝️ tell me which one to dig into." },
      ]
    : [];
  const system = buildSystemPrompt(tools, gate);
  const messages: ModelMessage[] = [
    { role: "user", content: buildContextMessage(profileSnapshot(row)) },
    ...history,
    { role: "user", content: c.message },
  ];
  const result = await generateText({ model: entry.model, system, messages, tools, stopWhen: stepCountIs(3), maxRetries: 0 });
  const reply = result.text.trim() || `(no words, called ${result.toolCalls.map((t) => t.toolName).join(", ")})`;
  return { reply, given: JSON.stringify([messages, c.cards ? CARDS : null]) };
}

async function live(label: string) {
  const { withUsageSink } = await import("@/lib/llm/usage");
  mkdirSync(dir, { recursive: true });
  const run: Run = existsSync(runFile(label))
    ? load(label)
    : { label, model: MODEL, createdAt: new Date().toISOString(), given: {}, replies: {} };
  if (run.model !== MODEL) throw new Error(`${label} was run on ${run.model}; pick another label.`);
  let nextAt = 0;
  for (let n = 1; n <= TRIES; n++) {
    for (const c of CASES) {
      const key = `${c.id}#${n}`;
      if (key in run.replies) continue;
      for (let attempt = 1; ; attempt++) {
        await sleep(Math.max(0, nextAt - Date.now()));
        const started = Date.now();
        let spent = 0;
        try {
          const { reply, given } = await withUsageSink(
            (u) => (spent += u.input + u.output),
            () => ask(c),
          );
          run.replies[key] = reply;
          run.given[c.id] = given;
          writeFileSync(runFile(label), JSON.stringify(run, null, 2) + "\n");
          console.log(`${key}: ${flags(c, reply, given).join(", ") || "nothing flagged"}`);
          nextAt = started + (spent / TOKENS_A_MINUTE) * 60_000;
          break;
        } catch (err) {
          if (attempt >= 4) throw err;
          console.error(`  ${key} attempt ${attempt} failed, waiting a minute: ${(err as Error).message.slice(0, 160)}`);
          nextAt = Date.now() + 60_000;
        }
      }
    }
  }
  score(run);
}

function score(run: Run) {
  let written = 0;
  let flagged = 0;
  const lines: string[] = [];
  for (const [key, reply] of Object.entries(run.replies)) {
    const c = CASES.find((x) => key.startsWith(`${x.id}#`));
    if (!c || reply.startsWith("(no words")) continue;
    written++;
    const found = flags(c, reply, run.given[c.id]);
    if (found.length) {
      flagged++;
      lines.push(`  ${key}: ${found.join(", ")}`);
    }
  }
  console.log(`${run.label} (${run.model}): ${flagged} of ${written} written replies flagged`);
  for (const line of lines) console.log(line);
}

async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--run");
  if (i !== -1) await live(args[i + 1] ?? "after");
  else if (args.includes("--replay")) for (const label of args.slice(args.indexOf("--replay") + 1)) score(load(label));
  else {
    console.log("Pass --run <label> or --replay <label...>.");
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
