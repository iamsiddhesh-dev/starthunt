// Phase 6 — outreach drafts (REVISED-PLAN.md §8 Phase 6, §10).
//
// Per match, generate a cold email + a LinkedIn connection-note DM, each with a
// SPECIFIC hook pulled from the actual job/company text and the one-line "lead
// with this" resume angle. DRAFTS ONLY — nothing here ever sends.
//
// Voice/tone comes from a hand-written outreach template that measurably
// out-performed generic applications:
//   - Cold email: real hook → something the candidate actually built or shipped,
//     with the overlap made explicit → a one-line self-description → the role
//     shape → "worth a 15-min call? happy to build a POC against your product
//     first".
//   - LinkedIn DM: same idea compressed into the 300-char connection-note limit.
//   - The "POC first" offer is the differentiator; the hook MUST be real (a
//     generic hook reads as spam).
//
// Every candidate-specific detail — name, self-description, background — comes
// from the profile row. Nothing about any one person belongs in this file: a
// hardcoded name here signs every user's outreach with the wrong one.
//
// The exit-test criterion is enforced in code, not just asked for in the prompt:
// no leftover [BRACKET] placeholders, and the LinkedIn note within its char cap.
// If the model leaves one in, we do a corrective regeneration pass rather than
// shipping an unusable draft.

import {
  promisesMoney,
  strangeLinks,
  stripStrangeLinks,
  withoutEmDashes,
  withoutMoneyPromises,
} from "@starthunt/core";
import { z } from "zod";
import { extractStructured, type CallerKeys } from "@/lib/llm";
import {
  buildDraftPrompt,
  DRAFT_PROMPT_ID,
  LINKEDIN_MAX_CHARS,
  type DraftMatch,
  type DraftJob,
  type DraftProfile,
} from "@starthunt/llm/prompts";

export { LINKEDIN_MAX_CHARS };
export type { DraftExperience, DraftJob, DraftMatch, DraftProfile, DraftProject } from "@starthunt/llm/prompts";

export interface OutreachDrafts {
  email: { subject: string; body: string };
  linkedin: { body: string };
}

// A "[PLACEHOLDER]" is the failure mode the exit test forbids: an unfilled
// template slot. Real prose almost never contains bracketed spans, so flagging
// any [...] of a placeholder-ish length is safe and catches leftovers reliably.
const PLACEHOLDER_RX = /\[[^\]\n]{1,80}\]/g;

export function findPlaceholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_RX)].map((m) => m[0]);
}

// The only links a draft may carry: the candidate's own.
const theirLinks = (profile: DraftProfile) =>
  [profile.githubUrl, ...profile.projects.map((p) => p.url)].filter((l): l is string => !!l);

function draftIssues(d: OutreachDrafts, allowed: string[]): string[] {
  const issues: string[] = [];
  const strange = strangeLinks(`${d.email.subject}\n${d.email.body}\n${d.linkedin.body}`, allowed);
  if (strange.length) {
    issues.push(`Remove these links and addresses, which are not the candidate's: ${[...new Set(strange)].join(", ")}.`);
  }
  if (promisesMoney(`${d.email.body}\n${d.linkedin.body}`)) {
    issues.push("Remove every offer to pay a deposit or a fee. The candidate never pays to apply.");
  }
  const leftovers = [
    ...findPlaceholders(d.email.subject),
    ...findPlaceholders(d.email.body),
    ...findPlaceholders(d.linkedin.body),
  ];
  if (leftovers.length) {
    issues.push(`Unfilled template placeholders were left in: ${[...new Set(leftovers)].join(", ")}. Replace every one with a real, specific detail, or remove that clause entirely if there is no real value for it.`);
  }
  if (d.linkedin.body.length > LINKEDIN_MAX_CHARS) {
    issues.push(`The LinkedIn note is ${d.linkedin.body.length} characters; it MUST be ${LINKEDIN_MAX_CHARS} or fewer. Tighten it.`);
  }
  return issues;
}

export const draftSchema = z.object({
  email: z.object({
    subject: z
      .string()
      .describe("Cold email subject. Pattern: \"Built <project>, relevant to <company>'s <product area>\". Real project + real product area, no brackets."),
    body: z
      .string()
      .describe("The full cold email body, greeting to sign-off, newlines between paragraphs. Signed with the candidate's first name. No placeholders."),
  }),
  linkedin: z.object({
    body: z
      .string()
      .describe(`A single LinkedIn connection-note message, ${LINKEDIN_MAX_CHARS} characters or fewer, no subject line, no placeholders.`),
  }),
});

export async function generateDrafts(
  profile: DraftProfile,
  job: DraftJob,
  match: DraftMatch,
  // Their own provider keys, when they brought some.
  caller?: CallerKeys,
): Promise<OutreachDrafts> {
  let corrections: string[] = [];
  let last: OutreachDrafts | null = null;

  // One initial attempt + up to 2 corrective passes. The model is explicitly
  // told what it left wrong, which reliably clears placeholders / length in one
  // retry; the loop is a safety net, not the expected path.
  for (let attempt = 0; attempt < 3; attempt++) {
    const written = await extractStructured({
      task: "draftGeneration",
      promptId: DRAFT_PROMPT_ID,
      prompt: buildDraftPrompt(profile, job, match, corrections),
      schema: draftSchema,
      caller,
    });
    // Before the checks: taking a dash out changes the length they count.
    const drafts: OutreachDrafts = {
      email: { subject: withoutEmDashes(written.email.subject), body: withoutEmDashes(written.email.body) },
      linkedin: { body: withoutEmDashes(written.linkedin.body) },
    };
    last = drafts;
    const issues = draftIssues(drafts, theirLinks(profile));
    if (issues.length === 0) return drafts;
    corrections = issues;
  }

  // A job post that keeps talking the model into a link or a payment must not
  // cost them the draft: take those out and check what is left.
  const clean = (text: string) => withoutMoneyPromises(stripStrangeLinks(text, theirLinks(profile)));
  const safe: OutreachDrafts = {
    email: { subject: clean(last!.email.subject), body: clean(last!.email.body) },
    linkedin: { body: clean(last!.linkedin.body) },
  };
  const left = draftIssues(safe, theirLinks(profile));
  if (left.length === 0) return safe;

  // Exhausted retries — surface it rather than shipping a broken draft. The
  // exit test asserts this never happens against the real corpus.
  throw new Error(`Draft generation left unresolved issues after retries: ${left.join(" | ")}`);
}
