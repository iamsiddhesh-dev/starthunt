// A trace names its prompt by id. That is only worth something if the id changes
// whenever the wording does, so each id is pinned to a hash of the wording.
//
// Failing here means you changed a prompt: raise its version, then update the
// hash in PINNED.

import { createHash } from "node:crypto";
import { RERANK_PROMPT_ID, rerankPrompt } from "@starthunt/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDraftPrompt,
  buildExtractionPrompt,
  buildHardeningPrompt,
  DRAFT_PROMPT_ID,
  EXTEND_PROMPT,
  EXTRACTION_PROMPT_ID,
  GETTING_STARTED,
  HARDENING_PROMPT_ID,
  PERSONA_PROMPT_ID,
  QUESTIONS,
  SUMMARIZE_PROMPT,
  SUMMARY_PROMPT_ID,
  SYSTEM_PROMPT,
  TOOL_NOTES,
} from "../src/prompts";

beforeEach(() => {
  // The resume prompts carry today's date.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});
afterEach(() => vi.useRealTimers());

const experience = [{ title: "Intern", company: "Acme", duration: "3 months", summary: "built flows" }];
const projects = [{ name: "atlas", description: "maps", technologies: ["ts"], url: "https://atlas.example" }];
const job = { title: "Engineer", company: "Co", location: "Pune", description: "<p>we build</p>", applyUrl: null };

function render(): Record<string, string> {
  const draft = buildDraftPrompt(
    { name: "Aarav Mehta", githubUrl: "https://github.com/a", headline: "backend dev", projects, experience },
    job,
    { leadProof: "atlas", leadProofType: "project", standoutProject: "other", rationale: "r", gaps: ["k8s"] },
    ["too long"],
  );
  const draftEmpty = buildDraftPrompt(
    { name: null, githubUrl: null, headline: null, projects: [], experience: [] },
    { ...job, location: null, description: null },
    { leadProof: "Intern at Acme", leadProofType: "experience", standoutProject: null, rationale: "r", gaps: [] },
    [],
  );
  const rerank = rerankPrompt(
    {
      name: "Aarav",
      seniority: "junior",
      yearsExperience: 1,
      isCurrentStudent: false,
      location: "Pune",
      skills: ["ts"],
      projects: [{ ...projects[0], source: "resume" }],
      experience,
      embedding: [],
      summaryText: "summary",
    },
    [
      {
        vectorScore: 0.5,
        cand: {
          jobId: "j",
          title: "Engineer",
          description: "we build",
          location: "Pune",
          isRemote: true,
          salaryMin: 1,
          salaryMax: 2,
          applyUrl: null,
          source: "greenhouse",
          companyName: "Co",
          teamSize: 5,
          ycBatch: "W24",
        },
      },
    ],
  );
  return {
    [PERSONA_PROMPT_ID]: [SYSTEM_PROMPT, GETTING_STARTED, QUESTIONS, JSON.stringify(TOOL_NOTES)].join("\n"),
    [SUMMARY_PROMPT_ID]: [SUMMARIZE_PROMPT, EXTEND_PROMPT].join("\n"),
    [EXTRACTION_PROMPT_ID]: buildExtractionPrompt("RESUME"),
    [HARDENING_PROMPT_ID]: buildHardeningPrompt("RESUME", { name: "A" }),
    [DRAFT_PROMPT_ID]: draft + draftEmpty,
    [RERANK_PROMPT_ID]: rerank,
  };
}

const PINNED: Record<string, string> = {
  "draft@3": "0cd5219c271c2e70",
  "extraction@2": "91b01ed325ca6dbb",
  "hardening@2": "100e4f231520f337",
  "persona@11": "8b7233c8daf50a1f",
  "rerank@1": "e9e94eec3fc57204",
  "summary@3": "d51d48d918274acc",
};

describe("prompt versions", () => {
  it("pins each prompt id to its wording", () => {
    const actual = Object.fromEntries(
      Object.entries(render()).map(([id, text]) => [id, createHash("sha256").update(text).digest("hex").slice(0, 16)]),
    );
    expect(actual).toEqual(PINNED);
  });
});
