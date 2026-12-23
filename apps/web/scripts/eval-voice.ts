// How the chat agent talks: the same eight messages to one model, before and
// after a change to its instructions. Length and Hindi words are counted; whether
// it still sounds right is for a person to read.
//
//   pnpm --filter web eval:voice -- --run after       live, 8 calls, about 30k tokens
//   pnpm --filter web eval:voice -- --compare before after
//
// Runs on gpt-oss-120b, with no tools able to act. --model
// @cf/openai/gpt-oss-120b asks Cloudflare's copy of it; compare two runs of the
// same one. Use a test key. A run stopped by a limit carries on when started
// again.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withoutEmDashes } from "@starthunt/core";
import { generateText, type ToolSet } from "ai";
import { EVAL_DIR, loadProfiles } from "../eval/golden";

const at = process.argv.indexOf("--model");
const MODEL = at === -1 ? "openai/gpt-oss-120b" : process.argv[at + 1];
const TOKENS_A_MINUTE = 8_000;

const MESSAGES = [
  "hey, i'm aarav",
  "what do you think of my profile so far?",
  "got rejected again today. third one this week.",
  "how should i prep for a backend interview?",
  "bhai pune me backend ke liye kya scene hai?",
  "my resume says i'm passionate about technology. is that fine?",
  "i applied to 30 roles last night and followed up on none of them",
  "what should i learn next, kubernetes or rust?",
];
// The one message written in Hinglish, where Hindi words back are right.
const HINGLISH = new Set([4]);
const HINDI = new Set(
  "bhai yaar arre arrr scene chal bas matlab dekh sahi hai seedha thoda bilkul tension kya baat haan toh baaki nahi abhi accha acha theek karo kar le lo ka ke ko kaam jayega mat".split(" "),
);

interface Run {
  label: string;
  model: string;
  createdAt: string;
  replies: string[];
}

const dir = join(EVAL_DIR, "voice");
const runFile = (label: string) => join(dir, `${label}.json`);
const load = (label: string) => JSON.parse(readFileSync(runFile(label), "utf8")) as Run;
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? [];

function score(run: Run) {
  // A reply that only called a tool has no words of the agent's to measure.
  const written = run.replies.filter((r) => !r.startsWith("(no words"));
  const counts = written.map((r) => words(r).length);
  const english = run.replies.filter((_, i) => !HINGLISH.has(i));
  const hindi = english.reduce((a, r) => a + words(r).filter((w) => HINDI.has(w)).length, 0);
  const sorted = [...counts].sort((a, b) => a - b);
  const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2;
  console.log(
    `${run.label} (${run.model}): words in ${written.length} written replies, median ${median}, longest ${sorted.at(-1)}; ` +
      `Hindi words in ${english.length} replies to English: ${hindi}; replies using markdown: ${run.replies.filter((r) => /\*\*|`|^#|^\s*(?:[-*]|\d+\.) /m.test(r)).length}`,
  );
}

async function live(label: string) {
  const llm = await import("@/lib/llm");
  const { withUsageSink } = await import("@/lib/llm/usage");
  const { buildContextMessage, buildSystemPrompt, buildTools, profileSnapshot } = await import("@/lib/chat/agent");
  const entry = llm.chatModelChain().find((c) => c.modelId === MODEL);
  if (!entry) throw new Error(`No key for ${MODEL}.`);

  const f = loadProfiles()[0].resumeFacts;
  const gate = { canSearch: true, hasSearched: false };
  const ctx = { userId: "eval", emit: () => {}, collectedJobs: [], sentMemeThisTurn: false, recentMemeIds: [], isAnonymous: true };
  // Without execute, a tool call is recorded and nothing happens.
  const tools = Object.fromEntries(
    Object.entries(buildTools(ctx, gate)).map(([k, t]) => [k, { ...t, execute: undefined }]),
  ) as ToolSet;
  const row = {
    name: f.name,
    seniority: f.seniority,
    resumeFacts: f,
    skills: f.skills,
    projects: f.projects,
    resumePath: "resume.pdf",
    github: null,
  } as unknown as Parameters<typeof profileSnapshot>[0];

  mkdirSync(dir, { recursive: true });
  const run: Run = existsSync(runFile(label))
    ? load(label)
    : { label, model: MODEL, createdAt: new Date().toISOString(), replies: [] };
  if (run.model !== MODEL) throw new Error(`${label} was run on ${run.model}; pick another label.`);
  let nextAt = 0;
  for (const message of MESSAGES.slice(run.replies.length)) {
    await new Promise((r) => setTimeout(r, Math.max(0, nextAt - Date.now())));
    const started = Date.now();
    let spent = 0;
    const { text, toolCalls } = await withUsageSink(
      (u) => (spent += u.input + u.output),
      () =>
        generateText({
          model: entry.model,
          system: buildSystemPrompt(tools, gate),
          messages: [
            { role: "user", content: buildContextMessage(profileSnapshot(row)) },
            { role: "user", content: message },
          ],
          tools,
          maxRetries: 0,
        }),
    );
    run.replies.push(text.trim() || `(no words, called ${toolCalls.map((t) => t.toolName).join(", ")})`);
    writeFileSync(runFile(label), JSON.stringify(run, null, 2) + "\n");
    console.log(`> ${message}\n${run.replies.at(-1)}\n`);
    // Workers AI has no tokens-a-minute limit to wait out.
    nextAt = MODEL.startsWith("@cf/") ? 0 : started + (spent / TOKENS_A_MINUTE) * 60_000;
  }
  score(run);
}

function compare(a: string, b: string) {
  const [before, after] = [load(a), load(b)];
  const page = [`# Voice: ${a} and ${b}`, "", `${b} is shown as a user would see it, with em dashes taken out.`, ""];
  MESSAGES.forEach((m, i) =>
    page.push(`## ${m}`, "", `**${a}**`, "", before.replies[i] ?? "-", "", `**${b}**`, "", withoutEmDashes(after.replies[i] ?? "-"), ""),
  );
  const file = join(dir, `${a}-vs-${b}.md`);
  writeFileSync(file, page.join("\n"));
  score(before);
  score(after);
  console.log(`saved ${file}`);
}

async function main() {
  const args = process.argv.slice(2);
  const run = args.indexOf("--run");
  const both = args.indexOf("--compare");
  if (run !== -1) await live(args[run + 1] ?? "after");
  else if (both !== -1) compare(args[both + 1], args[both + 2]);
  else {
    console.log("Pass --run <label> or --compare <label> <label>.");
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
