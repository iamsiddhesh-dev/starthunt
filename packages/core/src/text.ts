// Job and profile text, as the gates, the embedder and the re-rank read it.

import { linkedinWork, scrubber } from "./personal";
import type { MatchExperience, MatchProject } from "./types";

/** Postgres refuses this character in text and in JSON, and some PDFs are full of it. */
export const withoutNul = (s: string) => s.replaceAll("\u0000", "");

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

/** The text a profile is embedded from, to be compared with the job vectors. It
 *  says what they have done, not who they are: no name, no portfolio address,
 *  and no contact details left inside the free text. */
export function profileEmbeddingText(p: {
  name: string | null;
  /** A second name for them, such as the one on GitHub. */
  otherName?: string | null;
  skills: string[];
  projects: Pick<MatchProject, "name" | "description" | "technologies">[];
  experience: MatchExperience[];
  linkedinText?: string | null;
}): string {
  const scrub = scrubber([p.name, p.otherName], p.linkedinText);
  const parts: string[] = [];
  if (p.skills.length) parts.push(`Skills: ${p.skills.join(", ")}`);
  if (p.projects.length) {
    parts.push(
      "Projects:\n" +
        p.projects
          .map((x) => `- ${scrub(x.name)}: ${scrub(x.description)} (${x.technologies.join(", ")})`)
          .join("\n"),
    );
  }
  for (const e of p.experience) {
    parts.push(
      `Experience: ${scrub(e.title)} at ${scrub(e.company)}${e.duration ? ` (${e.duration})` : ""} — ${scrub(e.summary)}`,
    );
  }
  if (p.linkedinText) parts.push(`LinkedIn export text:\n${scrub(linkedinWork(p.linkedinText))}`);
  return parts.join("\n\n") || "empty profile";
}
