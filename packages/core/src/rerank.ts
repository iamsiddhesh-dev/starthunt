// Stage 3 of the matcher: what the re-rank model is asked, and what is done
// with its answer. The model call itself stays in the app.

import { workLabel } from "./eligibility";
import { z } from "zod";
import { mapLimit } from "./async";
import { stripHtml } from "./text";
import { withoutEmDashes } from "./chat";
import { stripStrangeLinks, withoutAiOrders } from "./untrusted";
import type { MatchProfile, RankedMatch, Ranked } from "./types";

// Jobs per Stage-3 LLM call. Batching bounds prompt size per call so no single
// request can exceed a provider's per-request token ceiling.
//
// Sizing is measured, not guessed: the profile block plus instructions is a
// fixed ~1.2k tokens, and each job adds ~250 (its metadata plus a
// JOB_DESC_CHARS-capped description). The tightest ceiling we target is Groq's
// 8000 TPM, and a request must fit with room to spare because the limit is
// per-MINUTE, not per-request — concurrent batches share it.
//   15 jobs measured 8431 tokens and was rejected outright ("Request too large
//   … Limit 8000"). That was the original production crash.
//    8 jobs lands near ~3.2k, so two can be in flight and still fit.
export const RERANK_BATCH_SIZE = 8;

// Characters of job description handed to the re-rank. The single biggest lever
// on prompt size; 700 was generous enough to push a batch over the limit.
export const JOB_DESC_CHARS = 500;

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------
// Stage 3 — LLM re-rank
// ---------------------------------------------------------------------------

// Exported for scripts/probe-providers.ts. SCALE-PLAN requires every new
// provider to be verified against a REAL schema from this codebase rather than
// a toy one, and this is the harder of the two real ones — a model that passes
// a flat probe can still score 0/3 here (lib/llm/index.ts:96 documents exactly
// that happening in production).
export const rerankSchema = z.object({
  matches: z.array(
    z.object({
      jobIndex: z.number().int().describe("the 1-based index of the job from the list"),
      score: z.number().min(0).max(100),
      leadProof: z
        .string()
        .describe(
          "what to lead with for this role: if the candidate has a REAL job/internship relevant to this role, cite it (title at company) — real experience beats projects. Only cite a project here if the candidate has no relevant experience at all.",
        ),
      leadProofType: z
        .enum(["experience", "project"])
        .describe("'experience' if leadProof is a job/internship, 'project' if it's a project"),
      standoutProject: z
        .string()
        .nullable()
        .describe(
          "the exact name of ONE candidate project worth ALSO mentioning, ONLY if it meaningfully strengthens the case beyond leadProof (e.g. it's an unusually strong, directly-relevant build). null if there's nothing worth adding.",
        ),
      gaps: z
        .array(z.string())
        .describe("concrete skills/experience this specific role wants that the candidate is missing; [] if none"),
      rationale: z
        .string()
        .describe(
          "one or two specific sentences: what this company is building and the concrete experience/project/skill overlap that makes it a fit. No boilerplate.",
        ),
      hiringSignal: z
        .enum(["verified", "inferred"])
        .describe("'verified' = a real open posting; 'inferred' = guessed from stage/size"),
    }),
  ),
});

function profileBlock(profile: MatchProfile): string {
  const experience = profile.experience
    .map(
      (e) =>
        `  - ${e.title} at ${e.company}${e.duration ? ` (${e.duration})` : ""}: ${e.summary}`,
    )
    .join("\n");
  const projects = profile.projects
    .map((p) => `  - ${p.name} [${p.source}]: ${p.description} (tech: ${p.technologies.join(", ") || "n/a"})`)
    .join("\n");
  return [
    `Name: ${profile.name ?? "unknown"}`,
    `Based in: ${profile.location ?? "not specified"}`,
    `Years of professional experience: ${profile.yearsExperience}`,
    `Seniority: ${profile.seniority ?? "unstated — treat as early-career"}`,
    `Skills: ${profile.skills.join(", ") || "n/a"}`,
    `Real experience — jobs/internships (this is the STRONGEST proof of work; prioritize citing this when relevant):\n${experience || "  (none — this candidate has no professional experience yet, projects are their only proof of work)"}`,
    `Projects (secondary proof of work — cite when there's no relevant experience, or when a specific project is a standout that strengthens an experience-led case):\n${projects || "  (none)"}`,
    "",
    "Fuller background:",
    profile.summaryText,
  ].join("\n");
}

function jobsBlock(ranked: Ranked[]): string {
  return ranked
    .map((r, i) => {
      const c = r.cand;
      const desc = c.description ? stripHtml(withoutAiOrders(c.description)).slice(0, JOB_DESC_CHARS) : "(no description)";
      const salary =
        c.salaryMin || c.salaryMax ? `\n  salary: ${c.salaryMin ?? "?"}–${c.salaryMax ?? "?"}` : "";
      // The card says "listed as remote" when only the board says so; the model is
      // told "remote" as before, and what the posting states when it states it.
      const label = workLabel(c);
      const mode = label === "listed as remote" ? "remote" : label;
      return `[${i + 1}] ${c.title} @ ${c.companyName}\n  location: ${c.location ?? "n/a"}${
        mode ? ` (${mode})` : ""
      } | team: ${c.teamSize ?? "?"} | batch: ${c.ycBatch ?? "n/a"} | source: ${c.source}${salary}\n  ${desc}`;
    })
    .join("\n\n");
}

// Raise this when the wording below changes (tests in packages/llm fail
// otherwise), so traces say which prompt produced which scores.
// The job text is deliberately not fenced (untrusted.ts): fencing it took
// precision@10 from 0.675 to 0.600 over two runs (docs/adr/0006). What the
// model answers is checked below instead.
export const RERANK_PROMPT_ID = "rerank@1";

// Exported for scripts/measure-tokens.ts and scripts/compare-rerank.ts, which
// must count and send the exact prompt production sends.
export function rerankPrompt(profile: MatchProfile, ranked: Ranked[]): string {
  // Order matters for cost, not just clarity (Phase 1a). Groq caches the
  // longest identical prefix of a prompt and cached tokens do not count against
  // its limits. The instructions are the same for every user, so they go
  // first; the profile is the same for every batch of one search, so it comes
  // next; only the jobs differ per batch, so they go last.
  return `You are a hiring consultant working the recruiter side for ONE candidate. You are NOT a job board — rank by genuine fit, not company fame (REVISED-PLAN §10).

You will get the CANDIDATE, then a list of OPEN ROLES (already pre-filtered by role, seniority, location and vector similarity; each is a real live posting from a company's own applicant-tracking system).

TASK
Score EVERY role listed, 0–100, on the weighted combination:
- True-capability overlap: does what this company builds line up with what the candidate has actually DONE? Real, relevant job/internship experience is the strongest signal — weigh it above projects whenever the candidate has any. Projects are the primary signal only when the candidate has no relevant experience; an unusually strong, directly-relevant project can also add to (not replace) an experience-led case. Reward concrete overlap ("they're building onboarding, he shipped onboarding flows at Acme"), not vague topical similarity.
- Requirement & seniority match: use the candidate's "Years of professional experience" line. A role clearly wanting significantly more experience, or a senior/staff specialty, is a weak fit even if the domain matches — score it low and say so in gaps. Do not reward roles the candidate is plainly under-qualified for.
- Location feasibility, judged against where the candidate is based (their "Based in" line): an onsite role in a different country is a poor fit unless it is genuinely remote-friendly to their country. Reflect this in the score and call it out in gaps when relevant. If their location is "not specified", do not penalize any role on location.
- Hiring-signal strength: all of these are verified live openings, so use "verified"; only use "inferred" if you are truly guessing.

RULES
- Score and return ALL roles listed — do not omit any, do not pre-filter to a top N (a later step selects which ones to show).
- rationale MUST be specific to the actual company and a concrete piece of the candidate's proof-of-work. Never generic ("great fit for your skills"). If you cannot name a specific overlap, the score should be low.
- leadProof: if the candidate has real, relevant job/internship experience, cite it (title at company) — this is almost always the right choice when it exists. Only cite a project as leadProof when the candidate has no relevant experience at all.
- standoutProject: leave null unless a specific project genuinely adds something leadProof doesn't already cover — don't force one in just to fill the field.
- gaps are concrete and role-specific (a missing skill, missing years, a location mismatch). Empty array if genuinely none.
- Keep every field short: rationale at most two sentences and under 40 words, leadProof under 15 words, at most 3 gaps of a few words each.
- Never invent a hiring signal or a requirement that isn't in the role text.

CANDIDATE
${profileBlock(profile)}

OPEN ROLES
${jobsBlock(ranked)}`;
}

export type RerankResult = z.infer<typeof rerankSchema>;

/** "contiguous": ranks 1-8, 9-16, 17-24. "interleaved": ranks 1, 4, 7, ... then
 *  2, 5, 8, ..., so every batch holds strong and weak jobs. */
export type BatchLayout = "contiguous" | "interleaved";

/**
 * Which positions of `ranked` go into which model call. Each batch is scored on
 * its own, so who shares a batch can sway a score.
 */
export function layoutBatches(
  count: number,
  layout: BatchLayout = "contiguous",
  size: number = RERANK_BATCH_SIZE,
): number[][] {
  const positions = Array.from({ length: count }, (_, i) => i);
  if (layout === "contiguous") return chunk(positions, size);
  const batches = Math.ceil(count / size);
  return Array.from({ length: batches }, (_, b) => positions.filter((i) => i % batches === b));
}

// What the model says about its own evidence is checked before anyone reads it:
// the lead has to be a real project or job of this candidate.
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function grounded(
  m: { leadProof: string; leadProofType: "experience" | "project" },
  profile: MatchProfile,
): Pick<RankedMatch, "leadProof" | "leadProofType"> {
  const theirs = [...profile.projects.map((p) => p.name), ...profile.experience.flatMap((e) => [e.company, e.title])]
    .map(plain)
    .filter((name) => name.length > 1);
  // Nothing to check against, as with only a LinkedIn file: keep the words.
  if (theirs.length === 0) return { leadProof: stripStrangeLinks(m.leadProof), leadProofType: m.leadProofType };
  const said = plain(m.leadProof);
  if (theirs.some((name) => said.includes(name))) {
    return { leadProof: stripStrangeLinks(m.leadProof), leadProofType: m.leadProofType };
  }
  const job = profile.experience[0];
  if (job) return { leadProof: `${job.title} at ${job.company}`, leadProofType: "experience" };
  return { leadProof: profile.projects[0]?.name ?? "", leadProofType: "project" };
}

/**
 * Maps each batch's 1-based indices back onto the overall `ranked` array,
 * dropping any out-of-range or duplicate index the model might hallucinate.
 * `layout[i]` lists the positions of `ranked` that `results[i]` answers.
 * Returned best first; equal scores keep the vector order.
 */
export function mapBatchScores(
  layout: number[][],
  results: RerankResult[],
  ranked: Ranked[],
  profile: MatchProfile,
): RankedMatch[] {
  const seen = new Set<number>();
  const scored: RankedMatch[] = [];
  results.forEach(({ matches }, batchIdx) => {
    for (const m of matches) {
      const idx = layout[batchIdx][m.jobIndex - 1];
      if (idx === undefined || seen.has(idx)) continue;
      seen.add(idx);
      const c = ranked[idx].cand;
      const proof = grounded(m, profile);
      scored.push({
        jobId: c.jobId,
        title: c.title,
        company: c.companyName,
        location: c.location,
        isRemote: c.isRemote,
        workLabel: workLabel(c),
        applyUrl: c.applyUrl,
        teamSize: c.teamSize,
        ycBatch: c.ycBatch,
        source: c.source,
        score: m.score,
        vectorScore: ranked[idx].vectorScore,
        ...proof,
        leadProof: withoutEmDashes(proof.leadProof),
        standoutProject:
          profile.projects.find((p) => plain(p.name) === plain(m.standoutProject ?? ""))?.name ?? null,
        gaps: m.gaps.map((g) => withoutEmDashes(stripStrangeLinks(g))),
        rationale: withoutEmDashes(stripStrangeLinks(m.rationale)),
        hiringSignal: m.hiringSignal,
      });
    }
  });
  return scored.sort((a, b) => b.score - a.score || b.vectorScore - a.vectorScore);
}

/**
 * Threshold-based selection, not a fixed top-N: whatever scores >= minScore, so
 * how many come back depends on the person. Capped at maxResults. `matched`
 * counts the results before the cap.
 */
export function selectByThreshold(
  scored: RankedMatch[],
  opts: { minScore: number; maxResults: number },
): { results: RankedMatch[]; matched: number } {
  const out = scored.filter((m) => m.score >= opts.minScore);
  return { results: out.slice(0, opts.maxResults), matched: out.length };
}

export interface RerankOptions {
  minScore: number;
  maxResults: number;
  concurrency: number; // batches in flight at once
  layout?: BatchLayout;
  onBatchError?: (err: unknown, batchIdx: number) => void;
  /** Called as each batch comes back, with how many jobs have been read. */
  onBatch?: (jobsRead: number) => void;
}

/**
 * The whole re-rank: split into batches, score each, merge, select. The model
 * call is passed in, so production and the ranking eval run this same code.
 *
 * A batch that fails is dropped and the others still count. When every batch
 * fails it throws: an empty list would read as "no matches" for what is a
 * provider outage.
 */
export async function rerankAndSelect(
  profile: MatchProfile,
  ranked: Ranked[],
  scoreBatch: (prompt: string, batchIdx: number) => Promise<RerankResult>,
  opts: RerankOptions,
) {
  const layout = layoutBatches(ranked.length, opts.layout);
  let failedBatches = 0;
  let jobsRead = 0;
  const results = await mapLimit(layout, opts.concurrency, async (positions, batchIdx) => {
    try {
      return await scoreBatch(
        rerankPrompt(
          profile,
          positions.map((i) => ranked[i]),
        ),
        batchIdx,
      );
    } catch (err) {
      failedBatches++;
      opts.onBatchError?.(err, batchIdx);
      return { matches: [] };
    } finally {
      jobsRead += positions.length;
      opts.onBatch?.(jobsRead);
    }
  });
  if (layout.length > 0 && failedBatches === layout.length) {
    throw new Error(`All ${layout.length} rerank batch(es) failed.`);
  }
  const scored = mapBatchScores(layout, results, ranked, profile);
  return { ...selectByThreshold(scored, opts), scored, batches: layout.length, failedBatches };
}
