// Resume parsing is storage-agnostic: it takes bytes, never a path. Where the
// bytes came from (upload, test fixture) is the caller's problem.

import { nameInResume } from "@starthunt/core";
import { getDocumentProxy, extractText } from "unpdf";
import mammoth from "mammoth";
import { z } from "zod";
import { extractStructured, type CallerKeys } from "@/lib/llm";
import {
  buildExtractionPrompt,
  buildHardeningPrompt,
  EXTRACTION_PROMPT_ID,
  HARDENING_PROMPT_ID,
} from "@starthunt/llm/prompts";
import { CACHE_TTL_MS } from "@/lib/llm/cache";

export type ResumeFileKind = "pdf" | "docx" | "txt";

export function detectResumeKind(mimeType: string, filename: string): ResumeFileKind | null {
  const name = filename.toLowerCase();
  if (mimeType === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (
    mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  )
    return "docx";
  if (mimeType === "text/plain" || name.endsWith(".txt")) return "txt";
  return null;
}

export const resumeFactsSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  location: z.string().nullable(),
  seniority: z
    .string()
    .nullable()
    .describe("e.g. 'entry-level', 'junior', 'mid'; null if not inferable"),
  // Drives the match engine's eligibility gate (lib/agent/match.ts): a graduated
  // candidate should never be shown a role that requires active enrollment
  // ("must be currently pursuing a degree"), and vice versa. True only if the
  // resume states an in-progress degree (expected/future graduation date,
  // "currently pursuing", current year in program) — a past or unstated
  // graduation year means false.
  isCurrentStudent: z
    .boolean()
    .describe(
      "true only if the resume states the candidate is CURRENTLY enrolled in a degree program (expected/future graduation date, 'currently pursuing', etc). false if already graduated or education history has no clear in-progress program.",
    ),
  yearsOfExperience: z
    .number()
    .describe(
      "Years of RELEVANT professional/technical (software/engineering) experience, as a number. A student or new grad with only internships/projects is 0. Count full-time/professional roles only; do NOT count unrelated freelance (e.g. video editing) toward this number, and do NOT count academic projects. If unclear, use 0.",
    ),
  skills: z.array(z.string()),
  projects: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      technologies: z.array(z.string()),
    }),
  ),
  experience: z.array(
    z.object({
      company: z.string(),
      title: z.string(),
      duration: z.string().nullable(),
      summary: z.string(),
    }),
  ),
  education: z.array(
    z.object({
      institution: z.string(),
      degree: z.string(),
      graduationYear: z.string().nullable(),
    }),
  ),
});
export type ResumeFacts = z.infer<typeof resumeFactsSchema>;

// Exported for scripts/measure-tokens.ts, which counts the exact prompts sent.
export { buildExtractionPrompt, buildHardeningPrompt };

export async function extractResumeText(bytes: Uint8Array, kind: ResumeFileKind): Promise<string> {
  let text: string;
  if (kind === "pdf") {
    const pdf = await getDocumentProxy(bytes);
    // Page by page: merging them inside unpdf also folds every line into one,
    // and where a line starts is how a name is told from a mention.
    const pages = (await extractText(pdf)).text;
    text = pages.join("\n").replace(/[^\S\n]+/g, " ");
  } else if (kind === "docx") {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    text = result.value;
  } else {
    text = Buffer.from(bytes).toString("utf-8");
  }
  if (!text.trim()) {
    throw new Error(`${kind.toUpperCase()} produced no extractable text (empty file, or a scanned/image-only PDF)`);
  }
  return text;
}

export async function extractResumeFacts(text: string, cacheScope: string, caller?: CallerKeys): Promise<ResumeFacts> {
  return extractStructured({
    task: "resumeExtraction",
    promptId: EXTRACTION_PROMPT_ID,
    prompt: buildExtractionPrompt(text),
    schema: resumeFactsSchema,
    // Why 90 days, and why it lives in lib/llm/cache.ts rather than here:
    // scripts/sweep-llm-cache.ts deletes on the same number, so the reader and
    // the sweep have to share one constant or the sweep starts destroying rows
    // this call could still have used.
    cacheTtlMs: CACHE_TTL_MS.resumeExtraction,
    cacheScope,
    caller,
  });
}

// Non-fatal by design: this is a quality improvement on top of an already-valid
// extraction, and it sends the largest prompt we build (full resume + full
// prior JSON). If it fails for any reason, the un-hardened facts are still
// perfectly usable — returning those beats failing the whole upload.
export async function hardenResumeFacts(
  text: string,
  facts: ResumeFacts,
  cacheScope: string,
  caller?: CallerKeys,
): Promise<ResumeFacts> {
  try {
    return await extractStructured({
      task: "hardening",
      promptId: HARDENING_PROMPT_ID,
      prompt: buildHardeningPrompt(text, facts),
      schema: resumeFactsSchema,
      // Same terms as extraction itself — see CACHE_TTL_MS.
      cacheTtlMs: CACHE_TTL_MS.hardening,
      cacheScope,
      caller,
    });
  } catch {
    return facts;
  }
}

export async function parseResume(
  bytes: Uint8Array,
  kind: ResumeFileKind,
  // Whose resume this is. Cached extractions are only ever served back to them.
  cacheScope: string,
  // Their own provider keys, when they brought some.
  caller?: CallerKeys,
): Promise<{ text: string; facts: ResumeFacts }> {
  const text = await extractResumeText(bytes, kind);
  const rawFacts = await extractResumeFacts(text, cacheScope, caller);
  const facts = await hardenResumeFacts(text, rawFacts, cacheScope, caller);
  // A name the resume does not present as theirs is left empty, and the agent
  // asks for it.
  return { text, facts: { ...facts, name: facts.name && nameInResume(text, facts.name) ? facts.name : null } };
}
