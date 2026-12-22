// Shapes shared by the matching stages. No db, no llm: plain data.

import type { WorkLabel } from "./eligibility";

export interface MatchProject {
  name: string;
  description: string;
  technologies: string[];
  source: string;
}

export interface MatchExperience {
  title: string;
  company: string;
  duration: string | null;
  summary: string;
}

export interface MatchProfile {
  name: string | null;
  seniority: string | null;
  // Relevant professional/technical years, as a NUMBER (0 for a fresher / new
  // grad). This is what gates out senior, high-YOE roles — GitHub can't measure
  // it, so it comes from the resume/LinkedIn, defaulting to 0 when unknown.
  yearsExperience: number;
  // Drives the Stage-1 active-enrollment gate: a role requiring active student
  // status is dropped unless this is true, and vice versa. From the resume's
  // stated education status; defaults to false when unknown.
  isCurrentStudent: boolean;
  location: string | null;
  // Languages the resume or LinkedIn text names, besides English.
  languages?: string[];
  skills: string[];
  projects: MatchProject[];
  // Real jobs/internships, kept as a first-class structured field (not buried
  // in summaryText) so the LLM re-rank can weigh it as heavily as projects —
  // see the leadProof logic below, which prioritizes this over projects.
  experience: MatchExperience[];
  embedding: number[]; // 1024-dim (Cohere embed-v4.0), from profiles.embedding
  // Rich free-text the LLM re-rank reads (resume summary + experience). Kept
  // separate from `embedding` so the LLM sees prose, not a vector.
  summaryText: string;
}

export interface RankedMatch {
  // Set by persistRun once it has stored the run's `matches` rows, so a
  // drafts request can point at a real matches.id (Phase 6). The matcher itself
  // leaves this undefined — it doesn't persist anything.
  matchId?: string | null;
  // Set on a card loaded from a stored thread, when they have since applied.
  applied?: boolean;
  jobId: string;
  title: string;
  company: string;
  location: string | null;
  isRemote: boolean;
  workLabel: WorkLabel | null; // remote, hybrid or on-site, for the card
  applyUrl: string | null;
  teamSize: number | null;
  ycBatch: string | null;
  source: string;
  score: number; // 0-100, from the LLM
  vectorScore: number; // cosine, stage 2
  // What to lead with when reaching out. Real experience (a job/internship)
  // wins over a project whenever the candidate has relevant experience;
  // a project only leads when there's no relevant experience to cite.
  leadProof: string;
  leadProofType: "experience" | "project";
  // A specific project worth also calling out, ONLY when it meaningfully
  // strengthens the case beyond leadProof (e.g. leadProof is an internship,
  // but a project is an unusually strong, directly-relevant build). null
  // when there's nothing to add.
  standoutProject: string | null;
  gaps: string[];
  rationale: string;
  hiringSignal: "verified" | "inferred";
}

export interface Candidate {
  jobId: string;
  title: string;
  description: string | null;
  location: string | null;
  isRemote: boolean;
  salaryMin: number | null;
  salaryMax: number | null;
  applyUrl: string | null;
  source: string;
  companyName: string;
  teamSize: number | null;
  ycBatch: string | null;
}

export interface Ranked {
  cand: Candidate;
  vectorScore: number;
}
