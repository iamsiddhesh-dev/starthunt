// Job and profile text, as the gates, the embedder and the re-rank read it.

import type { MatchExperience, MatchProject } from "./types";

export function stripHtml(s: string): string {
  return s
    // No "<" inside a tag: with it, a run of unclosed "<" took quadratic time.
    .replace(/<[^<>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    // Last, so "&amp;lt;" stays the text "&lt;" instead of being decoded twice.
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function jobEmbeddingText(j: {
  title: string;
  companyName: string;
  location: string | null;
  teamSize: number | null;
  description: string | null;
}): string {
  const desc = j.description ? stripHtml(j.description).slice(0, 2000) : "";
  return `${j.title}\n${j.companyName} — ${j.location ?? "location n/a"} — team ${j.teamSize ?? "?"}\n${desc}`;
}

/** The text a profile is embedded from, to be compared with the job vectors. */
export function profileEmbeddingText(p: {
  name: string | null;
  skills: string[];
  projects: Pick<MatchProject, "name" | "description" | "technologies">[];
  experience: MatchExperience[];
  linkedinText?: string | null;
  portfolioUrl?: string | null;
}): string {
  const parts: string[] = [];
  if (p.name) parts.push(`Name: ${p.name}`);
  if (p.skills.length) parts.push(`Skills: ${p.skills.join(", ")}`);
  if (p.projects.length) {
    parts.push(
      "Projects:\n" +
        p.projects.map((x) => `- ${x.name}: ${x.description} (${x.technologies.join(", ")})`).join("\n"),
    );
  }
  for (const e of p.experience) {
    parts.push(`Experience: ${e.title} at ${e.company}${e.duration ? ` (${e.duration})` : ""} — ${e.summary}`);
  }
  if (p.linkedinText) parts.push(`LinkedIn export text:\n${p.linkedinText}`);
  if (p.portfolioUrl) parts.push(`Portfolio: ${p.portfolioUrl}`);
  return parts.join("\n\n") || "empty profile";
}
