import { fetchJson } from "./http";
import type { SourceCompany } from "./types";

// YC's public company API. ~244 pages x 25 ≈ 6,100 companies. IMPORTANT: the
// API is newest-batch-first, but batches interleave across pages (P/F/S/W) —
// never assume page number maps to batch age. Fetch broadly, filter on `batch`.

interface YcCompany {
  name?: string;
  slug?: string;
  website?: string;
  batch?: string;
  teamSize?: number;
  industries?: string[];
  regions?: string[];
  status?: string;
  oneLiner?: string;
  longDescription?: string;
}

interface YcPage {
  companies?: YcCompany[];
  totalPages?: number;
}

function pageUrl(page: number): string {
  return `https://api.ycombinator.com/v0.1/companies?page=${page}`;
}

function toSourceCompany(c: YcCompany): SourceCompany {
  return {
    name: c.name ?? "",
    slug: c.slug ?? null,
    website: c.website ?? null,
    source: "yc",
    ycBatch: c.batch ?? null,
    teamSize: typeof c.teamSize === "number" ? c.teamSize : null,
    industries: Array.isArray(c.industries) ? c.industries : [],
    regions: Array.isArray(c.regions) ? c.regions : [],
  };
}

// A page that fails after three tries is reported as missing, not as empty.
async function fetchPage(page: number, attempts = 3): Promise<YcPage | null> {
  for (let i = 0; i < attempts; i++) {
    try {
      const data = (await fetchJson(pageUrl(page))) as YcPage | null;
      if (data?.companies) return data;
    } catch (err) {
      if (i === attempts - 1) console.error(`  yc page ${page}: ${(err as Error).message}`);
    }
  }
  return null;
}

/** Above this share of pages missing, the list is not to be trusted. */
const MAX_MISSING = 0.05;

// Every YC company, one page at a time: the API answered 429 to most requests
// at eight in flight, and to none one at a time. About 260 pages.
export async function fetchYcCompanies({ maxPages = 300 } = {}): Promise<SourceCompany[]> {
  const first = await fetchPage(1);
  if (!first) throw new Error("the first page did not load");
  const pages = Math.min(first.totalPages ?? maxPages, maxPages);

  const all = [...(first.companies ?? [])];
  let missing = 0;
  for (let page = 2; page <= pages; page++) {
    const data = await fetchPage(page);
    if (data) all.push(...(data.companies ?? []));
    else missing++;
  }
  if (missing > pages * MAX_MISSING) throw new Error(`${missing} of ${pages} pages did not load`);

  return all.filter((c) => c.name).map(toSourceCompany);
}
