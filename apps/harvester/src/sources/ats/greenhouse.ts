import { fetchJson } from "../http";
import type { NormalizedJob } from "../types";

// Greenhouse lives on both boards-api.greenhouse.io (old) and job-boards
// (new); the board slug is the same on either. The v1 boards API serves both.
// content=true returns the (HTML) description.

interface GreenhouseJob {
  id?: number | string;
  title?: string;
  location?: { name?: string };
  absolute_url?: string;
  first_published?: string;
  updated_at?: string;
  content?: string;
}

function url(slug: string): string {
  return `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(
    slug,
  )}/jobs?content=true`;
}

const unescapeHtml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    // Last, so one pass removes one layer of escaping and no more.
    .replace(/&amp;/g, "&");

// The API sends the markup itself escaped ("&lt;p&gt;"): unescape it to see the
// tags, remove them, then unescape the text.
function plainText(content?: string): string | null {
  if (!content) return null;
  return unescapeHtml(unescapeHtml(content).replace(/<[^<>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchJobs(slug: string): Promise<NormalizedJob[] | null> {
  const data = await fetchJson(url(slug));
  const jobs = (data as { jobs?: GreenhouseJob[] } | null)?.jobs;
  if (!Array.isArray(jobs)) return null;

  return jobs.map((j) => {
    const loc = j.location?.name ?? null;
    return {
      source: "greenhouse",
      externalId: `greenhouse:${slug}:${j.id ?? j.absolute_url ?? j.title}`,
      title: j.title ?? "",
      description: plainText(j.content),
      location: loc,
      isRemote: /remote/i.test(loc ?? ""),
      employmentType: null,
      salaryMin: null,
      salaryMax: null,
      applyUrl: j.absolute_url ?? null,
      // `updated_at` moves on every edit, so an old posting would look new.
      postedAt: j.first_published
        ? new Date(j.first_published)
        : j.updated_at
          ? new Date(j.updated_at)
          : null,
    } satisfies NormalizedJob;
  });
}
