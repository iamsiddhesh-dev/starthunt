// The conversational agent (replaces the old fixed 6-step state machine in
// flow.ts). The conversation is now LLM-driven and open-ended: the user can say
// anything at any point, in any order, and keep talking after results land —
// there is no terminal step.
//
// The model drives, but every side effect goes through a TOOL, so the real work
// (matching, drafting, the tracker) stays in the same audited code paths the
// old flow used. The model chooses WHEN to act and how to talk about it; it
// never invents results.
//
// Tool calling constrains the model choice. Groq's gpt-oss models are measured
// to handle tools reliably, so the chat chain is Groq first, with Cloudflare
// Workers AI (the same gpt-oss-120b) as the backup. See chatModelChain().

import {
  hasToolCall,
  stepCountIs,
  streamText,
  tool,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { createReleaser, fence, type ChatAction, type ChatEvent } from "@starthunt/core";
import { db } from "@/lib/db";
import { matches, profiles, runs } from "@/db/schema";
import { ownWords, safeReply, theySaid } from "@/lib/chat/guards";
import { chatModelChain, fallbackModel, type CallerKeys } from "@/lib/llm";
import { withPrompt, withTask } from "@/lib/llm/usage";
import { consume, quotaMessage, refund, type QuotaVerdict } from "@/lib/usage/quota";
import { siteBusyBlocks, siteBusyMessage } from "@/lib/usage/tokens";
import { getExcludedJobIds, listApplications, listDueFollowups, markApplied } from "@/lib/applications";
import { buildMatchProfileFromRow } from "@/lib/agent/build-profile";
import { runMatch, type LocationPref, type TeamSizeBucket, type RankedMatch } from "@/lib/agent/match";
import { persistRun } from "@/lib/agent/persist";
import { pickMeme, MEME_MOODS } from "@/lib/memes";
import { topMatchesLine } from "@/lib/chat/top-matches";
import { fetchGithubProfile, parseGithubUsername } from "@/lib/profile/github";
import { embedStoredProfile, saveProfile as saveProfileRow } from "@/lib/profile/save";
import { hasProfileSource } from "@/lib/profile/merge";
import { reportError } from "@/lib/report";
import { UUID_RX } from "@/lib/user";
import {
  GETTING_STARTED,
  PERSONA_PROMPT_ID,
  QUESTIONS,
  SYSTEM_PROMPT,
  TOOL_NOTES,
} from "@starthunt/llm/prompts";

export type AgentEvent = Exclude<ChatEvent, { type: "conversation" }>;

// A card or a meme is saved before it is sent, so tools wait for those.
export type Emit = (event: AgentEvent) => void | Promise<void>;

export interface ToolContext {
  userId: string;
  emit: Emit;
  // Filled in when searchJobs runs, so the route can attach cards to the reply.
  collectedJobs: RankedMatch[];
  // The user's own short messages in this turn's window, not what they pasted. A
  // name or link is only stored when it is in here (lib/chat/guards.ts).
  theirWords?: string;
  // Links they gave in this turn, so a reply may repeat them.
  givenLinks?: string[];
  // One search a turn, whatever the model asks for.
  searched?: boolean;
  // Where the search looked, and whether there is now anything to search with:
  // which buttons the reply gets.
  searchedIn?: LocationPref;
  canSearch?: boolean;
  // Why a search did not run, said as written in place of the model's own words.
  // Asked to phrase it, the closing model has invented other reasons, and once
  // told them it had found jobs when the search had failed.
  fixedReply?: string;
  /** The search was refused for a limit that signing in raises. */
  limited?: boolean;
  // Hard cap backing the prompt's pacing rule. The prompt asks for at most one
  // meme every few messages; this guarantees at most one per turn even if the
  // model ignores that, since spamming memes is the failure mode that would
  // make the feature annoying rather than charming.
  sentMemeThisTurn: boolean;
  // Catalog ids already sent, so the same image doesn't repeat.
  recentMemeIds: string[];
  // Whether this account is still anonymous, for the search quota. Read once by
  // the route rather than re-queried inside a tool that may run several times.
  isAnonymous: boolean;
  // Their own provider keys. Threaded into runMatch so a BYOK user's job
  // re-rank runs on their key too, not just their chat — the search quota
  // exemption in lib/usage/quota.ts is only honest if that is actually true.
  callerKeys?: CallerKeys;
  // Ends with the turn, at its deadline or when they stop it.
  signal?: AbortSignal;
  // Told about each search charged, so the route can refund it if the turn dies
  // before the cards reach the user.
  onSearchCharge?: (charge: QuotaVerdict) => void;
}

async function loadProfileRow(userId: string) {
  const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  return row ?? null;
}

// Has this user ever run a search? Scoped to the user rather than the thread on
// purpose: someone who searched last week and opens a fresh chat to ask what
// needs chasing should still find getFollowups there.
async function hasSearchedBefore(userId: string): Promise<boolean> {
  const [row] = await db.select({ id: runs.id }).from(runs).where(eq(runs.userId, userId)).limit(1);
  return !!row;
}

// Which tools ride along this turn. Six schemas is a fixed cost on every single
// request, and half of them describe work that cannot be done yet: markApplied
// and getFollowups are meaningless before a search exists, and searchJobs
// itself only returns "no profile yet" until there is one to search against.
// Sending them anyway spends tokens from an 8k-per-minute budget to tell the
// model about doors that are locked.
export interface ToolGate {
  /** A profile with something to match on exists. */
  canSearch: boolean;
  /** This user has run at least one search, ever. */
  hasSearched: boolean;
}

// Whether this job was on a card of theirs, so it can be tied to an application.
async function wasShown(userId: string, jobId: string): Promise<boolean> {
  if (!UUID_RX.test(jobId)) return false;
  const [row] = await db
    .select({ id: matches.id })
    .from(matches)
    .innerJoin(runs, eq(matches.runId, runs.id))
    .where(and(eq(matches.jobId, jobId), eq(runs.userId, userId)))
    .limit(1);
  return !!row;
}

// What the model is told about the candidate: the getProfile tool's answer, and
// since Phase 1a also the context note at the start of every turn. Giving it up
// front saves the getProfile step a new conversation used to open with, which
// was a whole extra model call (~2.7k input tokens, one request) per chat.
type ProfileRow = NonNullable<Awaited<ReturnType<typeof loadProfileRow>>>;

// Sent with every turn, so what they did is kept short.
const SHOWN_JOBS = 4;
const SHOWN_PROJECTS = 5;

const clip = (text: string | null | undefined, max: number) =>
  !text ? undefined : text.length > max ? `${text.slice(0, max)}…` : text;

export function profileSnapshot(row: ProfileRow | null) {
  if (!row) return { hasProfile: false as const };
  const facts = (row.resumeFacts ?? null) as {
    yearsOfExperience?: number;
    location?: string | null;
    experience?: { title: string; company: string; summary?: string }[];
  } | null;
  const projects = (row.projects ?? []) as { name: string; description?: string | null; technologies?: string[] }[];
  return {
    hasProfile: true as const,
    name: row.name,
    seniority: row.seniority,
    location: facts?.location ?? null,
    yearsOfExperience: facts?.yearsOfExperience ?? 0,
    skills: (row.skills ?? []).slice(0, 25),
    // What they did, not only where: with the name alone the model filled in the
    // rest when asked about it.
    projects: projects.slice(0, SHOWN_PROJECTS).map((p) => ({
      name: p.name,
      what: clip(p.description, 160),
      tech: (p.technologies ?? []).slice(0, 6),
    })),
    experience: (facts?.experience ?? []).slice(0, SHOWN_JOBS).map((e) => ({
      role: `${e.title} at ${e.company}`,
      did: clip(e.summary, 300),
    })),
    hasResume: !!row.resumePath,
    hasGithub: !!row.github,
    canSearch: hasProfileSource(row),
  };
}

// The changing part of what the model is told, sent as the FIRST message rather
// than inside the system prompt. Groq caches the longest identical prefix of a
// request, and cached tokens do not count against its rate limits
// (console.groq.com/docs/prompt-caching). The system prompt and tool
// definitions are identical for every user in the same gate state, so keeping
// everything that differs per user or per conversation after them lets every
// request reuse that prefix.
export function buildContextMessage(
  snapshot: ReturnType<typeof profileSnapshot>,
  summary?: string,
  // From the tracker, which is the only record of them: the summary is not
  // allowed to hold any, since a pasted post once wrote one into it.
  applied: string[] = [],
): string {
  // Fenced: the profile came out of documents, and the summary out of messages
  // that may quote a job post.
  const parts = [`(context note, not written by them. their profile right now:\n${fence("profile", JSON.stringify(snapshot))})`];
  if (summary) {
    parts.push(
      `(EARLIER IN THIS CONVERSATION, summarized, treat as established fact, don't re-ask:\n${fence("chat", summary)})`,
    );
  }
  if (applied.length) {
    parts.push(`(applications on record:\n${fence("profile", applied.join("\n"))})`);
  }
  return parts.join("\n");
}

// The most recent applications the model is told about.
const APPLIED_SHOWN = 10;

const SEARCH_SNAG = "The search itself hit a snag on my end. Say that again and I'll give it another go.";

export function buildTools(ctx: ToolContext, gate: ToolGate): ToolSet {
  // Every way a search can fail to run ends here, so the user reads the reason.
  const refuseSearch = (reply: string) => {
    ctx.fixedReply = reply;
    return { ok: false as const, reason: reply };
  };
  const all = {
    getProfile: tool({
      description:
        "Re-read what is known about this candidate: name, skills, projects, experience, whether a resume or github is on file. The profile as it was at the start of this turn is already in the context note, so call this only if it may have changed since.",
      inputSchema: z.object({}),
      execute: async () => profileSnapshot(await loadProfileRow(ctx.userId)),
    }),

    saveProfile: tool({
      description:
        "Store their name, a GitHub URL/username, or a portfolio URL, the moment they give it, otherwise it is lost when the conversation compacts. Not for resumes or LinkedIn PDFs; those come through the attach button.",
      // .nullable().optional(), not just .nullable(). Nullable alone leaves all
      // three in the JSON Schema's `required` list, and Groq validates tool
      // calls against it strictly: a model that sends `{"name":"Meera Iyer"}` —
      // which is the correct call, and the one it actually makes when someone
      // only gives their name — is rejected with
      //   tool call validation failed: missing properties: 'githubUrl', 'portfolioUrl'
      // as a 400. That is not retryable and not a quota problem, so the turn
      // dies and the user gets the generic "something glitched" line. Observed
      // live on the very first thing a new visitor does: say their name.
      inputSchema: z.object({
        name: z.string().nullable().optional().describe("their name, exactly as given"),
        githubUrl: z.string().nullable().optional().describe("github url or bare username"),
        portfolioUrl: z.string().nullable().optional().describe("personal site / portfolio url"),
      }),
      execute: async (asked) => {
        const words = ctx.theirWords;
        const theirs = (value: string | null | undefined, find = value) =>
          value && (words === undefined || theySaid(find ?? value, words)) ? value : null;
        const name = theirs(asked.name);
        const username = asked.githubUrl ? parseGithubUsername(asked.githubUrl) : null;
        const githubUsername = theirs(asked.githubUrl, username) && username;
        const portfolioUrl = theirs(asked.portfolioUrl);
        if (!name && !githubUsername && !portfolioUrl) {
          const refused = asked.name || asked.githubUrl || asked.portfolioUrl;
          return {
            ok: false as const,
            reason: refused ? "Not saved: it is not something they wrote in a short message of their own. If it is theirs, ask them to send it by itself." : "Nothing to save.",
          };
        }
        ctx.givenLinks = [
          ...(ctx.givenLinks ?? []),
          ...(githubUsername ? [`https://github.com/${githubUsername}`] : []),
          ...(portfolioUrl ? [portfolioUrl] : []),
        ];

        const notes: string[] = [];
        let github: Awaited<ReturnType<typeof fetchGithubProfile>> | undefined;
        if (githubUsername) {
          try {
            github = await fetchGithubProfile(githubUsername);
          } catch (err) {
            // A bad handle shouldn't lose the name they gave in the same breath.
            notes.push(`Couldn't read that GitHub: ${(err as Error).message}`);
          }
        }

        const saved = await saveProfileRow(ctx.userId, {
          ...(name ? { name } : {}),
          ...(github ? { github } : {}),
          ...(portfolioUrl ? { portfolioUrl } : {}),
        });
        ctx.canSearch = saved.canSearch;

        return {
          ok: true as const,
          saved: { name: !!name, github: !!github, portfolio: !!portfolioUrl },
          // Tells the model whether it can search yet, or still needs a resume.
          canSearch: saved.canSearch,
          notes,
        };
      },
    }),

    searchJobs: tool({
      description:
        "Search the job database for roles matching this candidate. Returns ranked matches; the UI renders them as cards.",
      inputSchema: z.object({
        roleFocus: z
          .string()
          .describe("e.g. 'full-stack', 'ai', 'backend', 'frontend', 'fde', or 'any'"),
        locationPref: z
          .enum(["local", "remote", "anywhere"])
          .describe(
            // "anywhere" also offers office jobs abroad, so it must not be what
            // "India or remote" or no preference turns into.
            "'local' = their own country (from their profile) plus remote roles. the default: use it for '<their country> or remote' and when they state no preference. 'remote' = remote only. 'anywhere' = ONLY if they say they will relocate or want office jobs in other countries.",
          ),
        teamSizeBucket: z
          .enum(["lt10", "10-50", "50-200", "any"])
          .describe("company size; 'any' unless they said otherwise"),
      }),
      execute: async ({ roleFocus, locationPref, teamSizeBucket }) => {
        if (ctx.searched) return { ok: false as const, reason: "Already searched in this turn." };
        ctx.searched = true;
        const row = await loadProfileRow(ctx.userId);
        if (!row || !hasProfileSource(row)) {
          return refuseSearch(
            "I need something to match against first: a resume, a GitHub URL or a LinkedIn PDF.",
          );
        }
        // Saved while the embedding service was down: make the vector now.
        const embedding = row.embedding ?? (await embedStoredProfile(row));
        if (!embedding) {
          return refuseSearch(
            "Your profile is saved, but the matching service is down right now. Ask me to search again in a few minutes.",
          );
        }
        let matchProfile;
        try {
          matchProfile = buildMatchProfileFromRow({ ...row, embedding });
        } catch (err) {
          console.error("[chat] could not build the match profile:", err);
          reportError(err, "search");
          return refuseSearch(SEARCH_SNAG);
        }

        // The search quota is counted HERE rather than in the route, because
        // only the model knows whether a turn is going to search. Counted after
        // the profile checks above so a search that was never going to run
        // does not cost them one.
        //
        // Refusals are returned, not thrown, so they stay inside the
        // conversation instead of replacing the turn with an error bubble.
        // Past the site's daily soft cap, anonymous visitors stop starting
        // searches, the most expensive thing they can do (lib/usage/tokens.ts).
        if (await siteBusyBlocks({ isAnonymous: ctx.isAnonymous, caller: ctx.callerKeys })) {
          console.log(`[chat] site token cap refused an anonymous search for ${ctx.userId}`);
          ctx.limited = true;
          return refuseSearch(siteBusyMessage());
        }

        const searchQuota = await consume(ctx.userId, "search", {
          isAnonymous: ctx.isAnonymous,
          caller: ctx.callerKeys,
        });
        if (!searchQuota.allowed) {
          console.log(
            `[chat] quota refused ${ctx.userId}: ${searchQuota.used}/${searchQuota.limit} searches today`,
          );
          ctx.limited = true;
          return refuseSearch(quotaMessage("search", ctx.isAnonymous));
        }

        ctx.onSearchCharge?.(searchQuota);

        ctx.emit({ type: "step", message: "Looking through the job database" });
        // Never let anything below this line throw uncaught. If it does, the
        // exception does not become a server error page — the AI SDK catches
        // an uncaught tool-execute error and hands the raw thing to the MODEL
        // as the tool's own result (verified against
        // node_modules/ai/dist/index.js's executeToolCall). With nothing
        // telling it what a raw failure means, a live turn showed exactly
        // what it does with one: it invented an excuse and told a real user
        // to go search a competitor's site instead — see the incident on
        // looksLikeQuotaOrServerError in lib/llm/index.ts. Every other branch
        // in this tool already returns `{ ok: false, reason }` instead of
        // throwing; this is the one gap that let a raw exception through, and
        // Stage 3's mapLimit isolation (match.ts) is the same fix one layer
        // down — this catch is what stands in front of every OTHER way a
        // search can fail, not just that one.
        let results;
        try {
          const excludeJobIds = await getExcludedJobIds(ctx.userId);
          results = await runMatch(matchProfile, {
            userId: ctx.userId,
            roleFocus,
            locationPref: locationPref as LocationPref,
            teamSizeBucket: teamSizeBucket as TeamSizeBucket,
            excludeJobIds,
            onStep: (message) => ctx.emit({ type: "step", message }),
            // So the LLM re-rank — the expensive part of a search — runs on the
            // user's own key when they have one.
            caller: ctx.callerKeys,
            signal: ctx.signal,
          });
        } catch (err) {
          // Not a failed search: the turn is over, and the route settles it.
          if (ctx.signal?.aborted) throw err;
          console.error("[chat] search failed:", err);
          reportError(err, "search");
          await refund(ctx.userId, "search", searchQuota);
          return refuseSearch(SEARCH_SNAG);
        }

        // Persist so each card carries a matches.id that outreach drafts can
        // reference. A persistence failure must not lose good results.
        let jobs = results;
        try {
          jobs = await persistRun({
            userId: ctx.userId,
            profileId: row.id,
            roleFocus,
            filters: { locationPref, teamSizeBucket },
            results,
          });
        } catch {
          // Non-fatal: cards still render, the draft button just won't work.
        }

        ctx.collectedJobs = jobs;
        ctx.searchedIn = locationPref as LocationPref;
        await ctx.emit({ type: "jobs", jobs });

        // Hand the model a compact summary, NOT the full objects — it only
        // needs enough to comment intelligently, and the cards carry the rest.
        return {
          ok: true as const,
          count: jobs.length,
          matches: jobs.slice(0, 10).map((j) => ({
            title: j.title,
            company: j.company,
            score: j.score,
            location: j.location,
            work: j.workLabel,
            leadProof: j.leadProof,
            leadProofType: j.leadProofType,
            gaps: j.gaps,
          })),
        };
      },
    }),

    markApplied: tool({
      description: "Record that they applied to a role, so it stops showing up in future searches.",
      inputSchema: z.object({
        company: z.string(),
        roleTitle: z.string(),
        // Optional for the same reason as saveProfile's fields above: a model
        // that omits it rather than sending null gets the whole turn 400'd.
        jobId: z
          .string()
          .nullable()
          .optional()
          .describe("the job's id if it came from a result card, else null"),
      }),
      execute: async ({ company, roleTitle, jobId }) => {
        const id = await markApplied({
          userId: ctx.userId,
          jobId: jobId && (await wasShown(ctx.userId, jobId)) ? jobId : null,
          companyName: company,
          roleTitle,
        });
        return { ok: true as const, applicationId: id };
      },
    }),

    getFollowups: tool({
      description: "List applications that are due a follow-up nudge.",
      inputSchema: z.object({}),
      execute: async () => {
        const due = await listDueFollowups(ctx.userId);
        return {
          count: due.length,
          due: due.map((a) => ({ company: a.company, role: a.title, status: a.status })),
        };
      },
    }),

    sendMeme: tool({
      description:
        "Send a meme on a real emotional beat: a rejection, being ghosted, an absurd jd, the 2am grind, a genuine win. A reaction, not a reply. At most one per turn.",
      inputSchema: z.object({
        mood: z.enum(MEME_MOODS).describe("which beat this is reacting to"),
        query: z
          .string()
          .nullable()
          .describe("optional fallback search terms, short and visual, e.g. 'waiting for reply'"),
        caption: z.string().nullable().describe("optional short line under the image, in your voice"),
      }),
      execute: async ({ mood, query, caption }) => {
        if (ctx.sentMemeThisTurn) {
          return { ok: false as const, reason: "Already sent a meme this turn, just say your line." };
        }

        const picked = await pickMeme({
          mood,
          query: query ?? undefined,
          exclude: ctx.recentMemeIds,
        });
        if (!picked) {
          // No catalog entry, no Klipy key, or search came back empty. Not an
          // error — the agent just carries on in words.
          return { ok: false as const, reason: "No meme available for that mood. Continue without one." };
        }

        ctx.sentMemeThisTurn = true;
        if (picked.id) ctx.recentMemeIds.push(picked.id);
        await ctx.emit({
          type: "meme",
          url: picked.url,
          alt: picked.alt,
          caption: caption ? safeReply(caption) : undefined,
          memeId: picked.id,
        });

        // `sent: true` matters: it tells the model the image is already on
        // screen, so it doesn't then describe the meme in text.
        return { ok: true as const, sent: true as const, description: picked.alt };
      },
    }),
  };

  // getProfile and saveProfile are how the model learns anything at all, and
  // sendMeme is a reaction rather than an action — all three make sense from
  // the very first message.
  const enabled: ToolSet = {
    getProfile: all.getProfile,
    saveProfile: all.saveProfile,
    sendMeme: all.sendMeme,
  };
  if (gate.canSearch) enabled.searchJobs = all.searchJobs;
  if (gate.hasSearched) {
    enabled.markApplied = all.markApplied;
    enabled.getFollowups = all.getFollowups;
  }
  return enabled;
}

// Assembled per turn rather than kept as one frozen string, so the prompt never
// describes a tool this turn doesn't have or an onboarding step already done.
//
// Exported for scripts/measure-chat-tokens.ts, which reports what a turn
// actually costs. That measurement has to run against the real assembly — a
// copy of it in the script would drift and start reporting a prompt nobody
// sends.
export function buildSystemPrompt(tools: ToolSet, gate: ToolGate): string {
  const toolLines = Object.keys(tools)
    .map((name) => TOOL_NOTES[name])
    .filter(Boolean)
    .map((line) => `  - ${line}`)
    .join("\n");

  const sections = [
    SYSTEM_PROMPT,
    `- you have tools for the real work. use them instead of guessing:\n${toolLines}`,
  ];
  // Both of these are onboarding. Once they have a searchable profile the first
  // is instructions for a step that is finished, and once they have had results
  // the second is a script the thread has already played out — together about
  // 400 tokens on every turn, forever, for a conversation that moved past them.
  if (!gate.canSearch) sections.push(GETTING_STARTED);
  if (!gate.hasSearched) sections.push(QUESTIONS);
  // Nothing per-user or per-conversation goes in here: see buildContextMessage.

  return sections.join("\n\n");
}

type Releaser = ReturnType<typeof createReleaser>;

// Run one call, sending its words to the browser as they are written. A step
// that is followed by another was the model talking on its way to a tool, not
// the reply, so those words are taken back.
async function streamReply(options: Parameters<typeof streamText>[0], releaser: Releaser, emit: Emit) {
  // Errors are thrown below; the default also prints them.
  const result = streamText({ ...options, onError: () => {} });
  for await (const part of result.stream) {
    if (part.type === "start-step") {
      if (releaser.sent) emit({ type: "text-drop" });
      releaser.reset();
    } else if (part.type === "text-delta") {
      const words = releaser.push(part.text);
      if (words) emit({ type: "text-delta", delta: words });
    } else if (part.type === "error") {
      throw part.error;
    } else if (part.type === "abort") {
      throw options.abortSignal?.reason ?? new DOMException("The turn was stopped.", "AbortError");
    }
  }
  return result;
}

export interface ChatTurnResult {
  text: string;
  jobs: RankedMatch[];
  actions?: ChatAction[];
}

export interface ChatTurnInput {
  // The RECENT transcript, loaded from Postgres by /api/chat. Anything older is
  // already folded into `summary`, which the conversation carries between turns
  // (see lib/chat/conversations.ts). Before Phase B the client owned the whole
  // thread and replayed it here on every request.
  history: ModelMessage[];
  emit: Emit;
  // Resolved by the route, NOT here: getOrCreateUser may set the identity
  // cookie, and this function runs inside the response stream where headers
  // are already sent. See lib/user.ts.
  userId: string;
  summary?: string;
  // Catalog ids already sent in this thread, so the same image doesn't repeat.
  // Derived from stored messages since Phase B; it used to be a client-held
  // array shipped up with every request, for the same reason the transcript was.
  recentMemeIds?: string[];
  // The turn deadline, owned by the route (app/api/chat/route.ts). Passed all
  // the way down so an in-flight model call is actually cancelled at the
  // deadline instead of running on against a stream nobody is reading — and so
  // the chain stops being walked once there is no time left to walk it.
  signal?: AbortSignal;
  // Whether the account is still anonymous, which decides the search quota's
  // ceiling. Resolved by the route with everything else it reads up front.
  isAnonymous: boolean;
  // This user's OWN provider keys, if they brought any (SCALE-PLAN D.1).
  // Resolved by the route alongside userId, for the same reason it resolves
  // that: it is a database read, and everything that touches the database
  // before the stream opens belongs in the request scope. Plaintext and
  // server-only — never emit it, never put it in a log line.
  callerKeys?: CallerKeys;
  onSearchCharge?: (charge: QuotaVerdict) => void;
}

// The turn ran, called tools, and produced no words — the bug where a user
// waited minutes and got a canned "…what else can i dig into?" back. The model
// already has every tool result in front of it, so ask once more with NO tools
// passed: it cannot spend another step calling something, and the only output
// it can produce is text. What it says is decided by what actually happened,
// because it is looking at it.
async function closingText(params: {
  model: LanguageModel;
  system: string;
  history: ModelMessage[];
  responseMessages: ModelMessage[];
  toolCallCount: number;
  collectedJobs: RankedMatch[];
  signal?: AbortSignal;
  releaser: Releaser;
  emit: Emit;
}): Promise<string> {
  const { model, system, history, responseMessages, toolCallCount, collectedJobs, signal } = params;

  if (!signal?.aborted) {
    try {
      const text = await withTask("closing", async () => {
        const forced = await streamReply(
          {
            model,
            system,
            messages: [
              ...history,
              ...responseMessages,
              {
                role: "user",
                content:
                  "(system: you spent this turn's whole tool budget and said nothing back. reply NOW in words, in your normal voice: one or two lines on what you just found or did, then the next step. no tools left to call.)",
              },
            ],
            abortSignal: signal,
            maxRetries: 0,
          },
          params.releaser,
          params.emit,
        );
        return (await forced.text).trim();
      }, PERSONA_PROMPT_ID);
      if (text) return text;
    } catch (err) {
      // One extra completion is a nicety, not a requirement — a failure here
      // must not lose a turn whose tools already did the real work.
      console.error("[chat] forced closing completion failed:", err);
      reportError(err, "closing reply");
    }
  }

  // Last resort, decided by what the turn actually accomplished rather than a
  // generic nudge. Jobs on screen with no words under them is the worst version
  // of this bug, so that case gets a real sentence.
  if (collectedJobs.length > 0) {
    return topMatchesLine(collectedJobs);
  }
  if (toolCallCount > 0) {
    return "Looked into it and came back with nothing worth showing. Want me to run a fresh search instead?";
  }
  return "Arre, my brain buffered there. Say that again?";
}

function githubUrlOf(row: ProfileRow | null): string | null {
  const username = (row?.github as { username?: string } | null)?.username;
  return username ? `https://github.com/${username}` : null;
}

// Run one turn of the conversation.
export async function runChatTurn({
  history,
  emit,
  userId,
  summary,
  recentMemeIds = [],
  signal,
  isAnonymous,
  callerKeys,
  onSearchCharge,
}: ChatTurnInput): Promise<ChatTurnResult> {
  const ctx: ToolContext = {
    userId,
    emit,
    theirWords: ownWords(
      history.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content as string),
    ),
    collectedJobs: [],
    sentMemeThisTurn: false,
    recentMemeIds,
    isAnonymous,
    callerKeys,
    signal,
    onSearchCharge,
  };

  // Two small indexed reads, in parallel, to decide what this turn is allowed
  // to carry. Used ONLY for gating — the tools themselves still read the
  // profile fresh, since saveProfile can change it mid-turn.
  const [profileRow, hasSearched] = await Promise.all([
    loadProfileRow(userId),
    hasSearchedBefore(userId),
  ]);
  const canSearch = !!profileRow && hasProfileSource(profileRow);
  ctx.canSearch = canSearch;
  const done = (text: string): ChatTurnResult => {
    const actions: ChatAction[] = [];
    if (!ctx.canSearch) actions.push("attach-resume");
    if (ctx.collectedJobs.length > 0 && ctx.searchedIn !== "remote") actions.push("remote-only");
    if (ctx.limited && ctx.isAnonymous) actions.push("sign-in");
    return { text, jobs: ctx.collectedJobs, actions };
  };

  const tools = buildTools(ctx, { canSearch, hasSearched });
  // Nothing can be recorded before a first search.
  const applied = hasSearched
    ? (await listApplications(userId)).slice(-APPLIED_SHOWN).map((a) => `${a.title} at ${a.company} (${a.status})`)
    : [];

  // On a BYOK user's own key this chain is THEIR whole Groq account rather than
  // a slice of ours — see keysFor() in lib/llm, which uses a caller's key
  // exclusively rather than falling back to the shared pool.
  const model = fallbackModel(chatModelChain(callerKeys));

  const system = buildSystemPrompt(tools, { canSearch, hasSearched });
  const messages: ModelMessage[] = [
    { role: "user", content: buildContextMessage(profileSnapshot(profileRow), summary, applied) },
    ...history,
  ];

  // Every line the model wrote goes through this before anyone sees it, both
  // while it is being written and once it is whole.
  const shown = (text: string) =>
    safeReply(text, [
      profileRow?.portfolioUrl,
      githubUrlOf(profileRow),
      ...(ctx.givenLinks ?? []),
      ...ctx.collectedJobs.map((j) => j.applyUrl),
    ]);
  const releaser = createReleaser(shown);

  const result = await withPrompt(PERSONA_PROMPT_ID, () => streamReply({
    model,
    system,
    messages,
    tools,
    // Enough steps to look something up, act on it, then talk about it. A
    // search ENDS the turn: the cards are the answer, and the line under them
    // is built from the results (topMatchesLine) instead of a further model
    // step that re-sent the whole prompt plus the results (Phase 1a, about
    // 4-6k tokens and one request per search).
    stopWhen: [stepCountIs(6), hasToolCall("searchJobs")],
    abortSignal: signal,
    // The model does its own fallback and waiting (see tryInOrder). SDK retries
    // on top slept up to 37s on a busy model while another one sat idle.
    maxRetries: 0,
  }, releaser, emit));
  const [steps, finalText, totalUsage, toolCalls] = await Promise.all([
    result.steps,
    result.text,
    result.totalUsage,
    result.toolCalls,
  ]);

  // The binding constraint on this whole application is Groq's 8,000 tokens per
  // MINUTE — not latency, not storage — and without this line it is invisible.
  // `totalUsage` covers every step of the turn, not just the final call, which
  // is the number that actually competes for the budget.
  // `byok` records WHOSE quota this turn spent, which is the one thing the
  // capacity numbers cannot be read without once users bring their own keys. A
  // boolean only; never the key, never the last4.
  console.log(
    `[chat] tokens in=${totalUsage.inputTokens ?? "?"} out=${totalUsage.outputTokens ?? "?"}`,
    `steps=${steps.length} tools=${Object.keys(tools).length}`,
    `byok=${Boolean(callerKeys?.groq)}`,
  );

  // Unless another search in the same step did put jobs on screen.
  if (ctx.fixedReply && ctx.collectedJobs.length === 0) return done(ctx.fixedReply);

  const text = finalText.trim();
  if (text) return done(shown(text));

  // The turn ended on a search that found jobs: say so from the results. A
  // search that ran and found none falls through to closingText, because
  // "nothing found" needs the model's own words.
  const searched = steps.some((st) => st.toolCalls.some((c) => c.toolName === "searchJobs"));
  if (searched && ctx.collectedJobs.length > 0) {
    return done(topMatchesLine(ctx.collectedJobs));
  }

  // Tracing for whether the step budget is what's actually running out — the
  // plan raises stepCountIs(6) only if this says it is.
  console.warn("[chat] turn produced no text", {
    steps: steps.length,
    finishReason: await result.finishReason,
    toolCalls: toolCalls.map((c) => c.toolName),
  });

  return done(
    shown(await closingText({
      model,
      system,
      history: messages,
      responseMessages: await result.responseMessages,
      toolCallCount: toolCalls.length,
      collectedJobs: ctx.collectedJobs,
      signal,
      releaser,
      emit,
    })),
  );
}
