import { fetchJson, mapLimit } from "./http";
import type { NormalizedJob, SourceCompany } from "./types";

// Himalayas remote-jobs feed. Max 20 per request. SUPPLEMENT ONLY — probe
// showed it skews to large US companies, with few roles open to India. Each job
// carries its own company, so we emit company+job pairs for the harvester.

export interface HimalayasEntry {
  company: SourceCompany;
  job: NormalizedJob;
}

interface HimalayasJob {
  guid?: string;
  title?: string;
  excerpt?: string;
  description?: string;
  companyName?: string;
  companySlug?: string;
  companyLogo?: string;
  applicationLink?: string;
  pubDate?: number | string;
  minSalary?: number;
  maxSalary?: number;
  seniority?: string[] | string;
  employmentType?: string;
  locationRestrictions?: string[];
  categories?: string[];
}

// Himalayas sends pubDate as Unix SECONDS (e.g. 1784864401). `new Date(n)`
// reads MILLISECONDS, which put 484 jobs in January 1970 before this existed.
// A number below 1e12 is taken as seconds: 1e12 ms is September 2001, and 1e12
// s is far in the future, so the two readings can't be confused for real dates.
export function toPostedAt(pubDate: number | string | null | undefined): Date | null {
  if (pubDate == null || pubDate === "") return null;
  const n = typeof pubDate === "number" ? pubDate : /^\d+(\.\d+)?$/.test(pubDate.trim()) ? Number(pubDate) : NaN;
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(pubDate);
  return Number.isNaN(d.getTime()) ? null : d;
}

function url(offset: number): string {
  return `https://himalayas.app/jobs/api?limit=20&offset=${offset}`;
}

function toEntry(j: HimalayasJob): HimalayasEntry | null {
  if (!j.title || !j.companyName) return null;
  const restrictions = Array.isArray(j.locationRestrictions)
    ? j.locationRestrictions
    : [];
  const location = restrictions.length ? restrictions.join(", ") : "Remote";

  const company: SourceCompany = {
    name: j.companyName,
    slug: j.companySlug ?? null,
    website: null,
    source: "curated",
    ycBatch: null,
    teamSize: null,
    industries: Array.isArray(j.categories) ? j.categories : [],
    regions: restrictions,
  };

  const job: NormalizedJob = {
    source: "himalayas",
    externalId: `himalayas:${j.guid ?? j.applicationLink ?? `${j.companySlug}:${j.title}`}`,
    title: j.title,
    description: j.description ?? j.excerpt ?? null,
    location,
    isRemote: true,
    employmentType: j.employmentType ?? null,
    salaryMin: typeof j.minSalary === "number" ? j.minSalary : null,
    salaryMax: typeof j.maxSalary === "number" ? j.maxSalary : null,
    applyUrl: j.applicationLink ?? null,
    postedAt: toPostedAt(j.pubDate),
  };

  return { company, job };
}

export async function fetchHimalayas(pages = 15): Promise<HimalayasEntry[]> {
  const offsets = Array.from({ length: pages }, (_, i) => i * 20);
  const results = await mapLimit(offsets, 6, async (offset) => {
    const data = (await fetchJson(url(offset)).catch(() => null)) as
      | { jobs?: HimalayasJob[] }
      | null;
    return Array.isArray(data?.jobs) ? data!.jobs : [];
  });

  const entries: HimalayasEntry[] = [];
  for (const j of results.flat()) {
    const e = toEntry(j);
    if (e) entries.push(e);
  }
  return entries;
}
