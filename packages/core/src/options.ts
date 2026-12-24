// The numbers one search runs with, once the caller's overrides are applied.

import { seniorityDefaults } from "./gates";
import type { BatchLayout } from "./rerank";

export interface MatchOptionOverrides {
  minScore?: number; // default 50
  maxResults?: number; // cap on returned results; never above vectorTopK, which is its default
  vectorTopK?: number; // jobs handed to the re-rank; default 24 (3 batches of 8)
  candidateCap?: number; // rows the SQL shortlist returns for the JD gates to cut into; default max(150, 6*topK)
  maxYearsRequired?: number; // default from the candidate's years
  dropSeniorTitles?: boolean; // default from the candidate's years
}

export function resolveMatchOptions(yearsExperience: number, opts: MatchOptionOverrides) {
  // Fewer candidates handed to the LLM means fewer batches means fewer API
  // calls — the cheapest lever for making a fixed free-tier quota stretch
  // further, since job re-rank is the single heaviest task in the app.
  const topK = opts.vectorTopK ?? 24;
  const seniority = seniorityDefaults(yearsExperience);
  return {
    topK,
    // The two JD gates read the full description and run in JS, so the SQL
    // shortlist has to hand back more than topK rows for them to cut into.
    // Measured on the real corpus, the gates drop ~37% of a filtered pool, so
    // 6x topK leaves a wide margin. The window also bounds database egress.
    window: opts.candidateCap ?? Math.max(150, topK * 6),
    // The eval's cut-off table (docs/NUMBERS.md): 70, relaxed to 60, hid about
    // half of the good jobs. 50 shows 2 more good ones a search for 0.3 more bad.
    minScore: opts.minScore ?? 50,
    // A search can't return more jobs than were scored.
    maxResults: Math.min(opts.maxResults ?? topK, topK),
    // Each batch is scored on its own, so a job's score leans on its neighbours.
    // Dealing the ranks round-robin keeps that from lining up with vector rank.
    layout: "interleaved" as BatchLayout,
    maxYears: opts.maxYearsRequired ?? seniority.maxYears,
    dropSeniorTitles: opts.dropSeniorTitles ?? seniority.dropSeniorTitles,
    dropInternships: seniority.dropInternships,
  };
}
