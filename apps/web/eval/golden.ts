// The golden set of the ranking eval: made-up candidates, a frozen pool of real
// public job postings for each, and a human-checked grade for every pair.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profileEmbeddingText, type Candidate, type MatchProfile } from "@starthunt/core";
import { buildMatchProfileFromRow } from "@/lib/agent/build-profile";
import type { LocationPref } from "@/lib/agent/match";
import type { ResumeFacts } from "@/lib/profile/resume";

export interface GoldenProfile {
  id: string;
  search: { roleFocus: string; locationPref: LocationPref };
  resumeFacts: ResumeFacts;
  reachableRx: string; // job locations this person could work from; only eval:freeze reads it
  embeddingText?: string; // written by eval:freeze: the exact text that was embedded
}

export interface PoolJob extends Candidate {
  rank: number; // position in the SQL vector shortlist when it was frozen
  vectorScores: Record<string, number>; // cosine similarity, by embedding model
}

export interface Pool {
  profileId: string;
  jobs: PoolJob[];
}

export interface Label {
  profileId: string;
  jobId: string;
  grade: 0 | 1 | 2 | 3;
  note: string;
}

export const EVAL_DIR = join(process.cwd(), "eval");
const file = (name: string) => join(EVAL_DIR, "golden", name);
const read = <T>(name: string) => JSON.parse(readFileSync(file(name), "utf8")) as T;
export const writeGolden = (name: string, data: unknown) =>
  writeFileSync(file(name), JSON.stringify(data, null, 2) + "\n");

export const loadProfiles = () => read<GoldenProfile[]>("profiles.json");
export const loadPools = () => read<Pool[]>("pools.json");
export const loadLabels = () => read<Label[]>("labels.json");

/** The same opening is often stored twice (two sources, or one per city). */
export const openingKey = (j: { companyName: string; title: string }) =>
  `${j.companyName}|${j.title}`.toLowerCase().replace(/\s+/g, " ");

/** The text production would embed for this resume. */
export function embeddingTextFor({ resumeFacts: f }: GoldenProfile): string {
  return profileEmbeddingText({
    name: f.name,
    skills: f.skills,
    projects: f.projects,
    experience: f.experience,
  });
}

/** The profile the matcher reads, built by the same function the app uses. */
export function matchProfileFor({ resumeFacts: f }: GoldenProfile): MatchProfile {
  return buildMatchProfileFromRow({
    name: f.name,
    seniority: f.seniority,
    resumeFacts: f,
    skills: f.skills,
    projects: f.projects.map((p) => ({ ...p, source: "resume" })),
    // Not read after the SQL shortlist, which the pools already froze.
    embedding: [0],
  });
}
