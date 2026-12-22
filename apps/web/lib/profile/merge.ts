// Fuses resume facts + GitHub + LinkedIn text + portfolio URL into the one
// profile shape stored in `profiles` (db/schema.ts), plus a single embedding
// and a human-readable playback summary the chat shows back to the user so
// they can correct it before matching runs on a wrong understanding
// (REVISED-PLAN.md §7 step 3).

import { profileEmbeddingText } from "@starthunt/core";
import { embedTexts } from "@/lib/llm";
import { reportError } from "@/lib/report";
import type { ResumeFacts } from "./resume";
import type { GithubProfile } from "./github";

export interface MergedProject {
  name: string;
  description: string;
  technologies: string[];
  source: "resume" | "github";
  url?: string;
}

export interface MergedProfile {
  name: string | null;
  skills: string[];
  projects: MergedProject[];
  seniority: string | null;
  /** Null when there is nothing to match on, or the embedding call failed. */
  embedding: number[] | null;
  playback: string;
}

/** What a stored profile is built from. */
export interface ProfileSources {
  resumeFacts?: ResumeFacts | null;
  github?: GithubProfile | null;
  linkedinText?: string | null;
  portfolioUrl?: string | null;
}

/** A name alone is nothing to match jobs against. */
export function hasProfileSource(p: {
  resumeFacts?: unknown;
  github?: unknown;
  linkedinText?: string | null;
  portfolioUrl?: string | null;
}): boolean {
  return !!(p.resumeFacts || p.github || p.linkedinText || p.portfolioUrl);
}

function derive(input: ProfileSources) {
  const { resumeFacts, github, linkedinText, portfolioUrl } = input;

  const skills = new Set<string>();
  for (const s of resumeFacts?.skills ?? []) skills.add(s);
  for (const r of github?.topRepos ?? []) if (r.language) skills.add(r.language);

  const projects: MergedProject[] = [
    ...(resumeFacts?.projects ?? []).map((p) => ({
      name: p.name,
      description: p.description,
      technologies: p.technologies,
      source: "resume" as const,
    })),
    ...(github?.topRepos ?? []).map((r) => ({
      name: r.name,
      description: r.description ?? "",
      technologies: r.language ? [r.language, ...r.topics] : r.topics,
      source: "github" as const,
      url: r.url,
    })),
  ];

  const name = resumeFacts?.name ?? github?.name ?? null;
  const seniority = resumeFacts?.seniority ?? null;

  const embeddingSource = profileEmbeddingText({
    name,
    skills: [...skills],
    projects,
    experience: resumeFacts?.experience ?? [],
    linkedinText,
    portfolioUrl,
  });

  return { name, skills: [...skills], projects, seniority, embeddingSource };
}

// Returns null rather than throwing: Cohere being down must not lose a profile,
// and the next search tries again.
async function embedProfile(source: string): Promise<number[] | null> {
  try {
    // The profile is matched AGAINST the job corpus, so it is a "query"; jobs
    // are embedded as "document".
    const [embedding] = await embedTexts([source], "query", { maxRetries: 0, timeoutMs: 8000 });
    return embedding;
  } catch (err) {
    console.warn("[profile] embedding failed:", (err as Error).message);
    reportError(err, "profile-embed");
    return null;
  }
}

/** `previous` is the stored profile and its vector, which is kept when the new
 *  text to embed is the same. A changed text never keeps the old vector. */
export async function mergeProfile(
  input: ProfileSources,
  previous?: { sources: ProfileSources; embedding: number[] },
): Promise<MergedProfile> {
  const { resumeFacts, github } = input;
  const { name, skills, projects, seniority, embeddingSource } = derive(input);

  let embedding: number[] | null = null;
  if (hasProfileSource(input)) {
    const unchanged = previous && derive(previous.sources).embeddingSource === embeddingSource;
    embedding = unchanged ? previous.embedding : await embedProfile(embeddingSource);
  }

  const playback = buildPlayback({ name, skills, projects, resumeFacts, github });

  return { name, skills, projects, seniority, embedding, playback };
}

function buildPlayback(params: {
  name: string | null;
  skills: string[];
  projects: MergedProject[];
  resumeFacts?: ResumeFacts | null;
  github?: GithubProfile | null;
}): string {
  const { name, skills, projects, resumeFacts, github } = params;
  const lines: string[] = [];

  if (name) lines.push(`I see you're ${name}.`);
  if (projects.length) {
    lines.push(
      `I found ${projects.length} project${projects.length === 1 ? "" : "s"}, strongest looks like ${projects[0].name}.`,
    );
  }
  if (skills.length) lines.push(`Skills I picked up: ${skills.slice(0, 10).join(", ")}${skills.length > 10 ? ", …" : ""}.`);
  // Independent/contract work reads as a gap on a resume when it's really the
  // opposite — someone found clients and delivered. Say so up front, so the
  // candidate knows it won't be treated as missing time.
  if (resumeFacts?.experience?.length) {
    const independent = resumeFacts.experience.filter((e) =>
      /freelance|contract|self[- ]employed|independent|consultant/i.test(`${e.title} ${e.summary}`),
    );
    if (independent.length) {
      lines.push(
        `I also see independent ${independent.map((e) => e.title).join(", ")} work — I'll frame that as proof of client delivery, not a gap.`,
      );
    }
  }
  if (github) lines.push(`GitHub: ${github.publicRepos} public repos, top ones weighted by stars/recency.`);
  if (!name && !projects.length && !skills.length) {
    lines.push("I didn't find enough to build a profile from — could you share a resume or GitHub link?");
  }
  return lines.join(" ");
}
