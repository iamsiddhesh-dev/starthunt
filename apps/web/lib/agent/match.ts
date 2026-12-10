// Phase 3 — the matching engine. Highest-leverage file in the system
// (REVISED-PLAN.md §8, §9): every result the user ever sees inherits its
// quality from here.
//
// Stages, in order:
//   1+2. Rule filter and vector rank (both SQL, one query) — role keywords,
//        location/remote, team-size bucket, is_active, exclude already-seen,
//        AND a seniority/years gate so a fresher is never shown "6+ years /
//        Senior / Staff" roles (title exclusion here; the JD "N+ years" parse
//        is applied just after, in JS, since it is not a regex). Then exact
//        cosine similarity between the profile embedding and each candidate's
//        PRE-COMPUTED job embedding, ordered and cut in Postgres. This stage
//        NEVER embeds at request time: job embeddings are backfilled offline by
//        the harvester (scripts/embed-jobs.ts), so a live search reads vectors
//        and waits on nothing.
//        These were two stages until Phase D, with the ranking looping in
//        JavaScript over up to 1500 whole job rows shipped out of Postgres —
//        up to 22.5 MB per search, measured, against a 5 GB/month egress
//        allowance. Ranking in place sends the vectors nowhere.
//   3. LLM re-rank        — scores those ~60 (in token-safe batches, see
//        RERANK_BATCH_SIZE) on true-capability overlap (real experience first,
//        projects second), requirement/seniority match, location
//        feasibility and hiring-signal strength -> every job that scores above
//        a threshold is returned (not a fixed top-N) with leadProof/gaps/
//        rationale.
//   4. Link liveness      — HEAD-check the final apply URLs and drop any that
//        have gone dead since the last harvest (catches same-day closures).
//
// All LLM/embedding traffic goes through lib/llm (the one choke point).

import { db } from "@/lib/db";
import { jobs, companies } from "@/db/schema";
import { and, eq, or, ilike, sql, notInArray, isNotNull, type SQL } from "drizzle-orm";
import { extractStructured, type CallerKeys } from "@/lib/llm";
import { CACHE_TTL_MS } from "@/lib/llm/cache";
import { mapLimit, UA } from "@/lib/sources/http";
import {
  RERANK_BATCH_SIZE,
  applyJdGates,
  chunk,
  jobEmbeddingText,
  mapBatchScores,
  requiredYears,
  requiresActiveEnrollment,
  rerankPrompt,
  rerankSchema,
  selectByThreshold,
  seniorityDefaults,
  type Candidate,
  type MatchExperience,
  type MatchProfile,
  type MatchProject,
  type Ranked,
  type RankedMatch,
} from "@starthunt/core";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type LocationPref = "local" | "remote" | "anywhere";
export type TeamSizeBucket = "lt10" | "10-50" | "50-200" | "any";

// The pure parts of the matcher live in packages/core. Re-exported so the app
// and the scripts keep one place to import the matcher from.
export { jobEmbeddingText, requiredYears, requiresActiveEnrollment, rerankPrompt, rerankSchema };
export type { Candidate, MatchExperience, MatchProfile, MatchProject, Ranked, RankedMatch };

export interface MatchOptions {
  // Whose search this is. The re-rank prompt carries their profile, so cached
  // scores are only ever served back to them. Scripts pass "script".
  userId: string;
  roleFocus: string; // 'fde' | 'full-stack' | 'ai' | 'frontend' | 'backend' | free text
  locationPref: LocationPref;
  teamSizeBucket?: TeamSizeBucket;
  excludeJobIds?: string[]; // already-applied jobs (Phase 5 wires the tracker in)
  // Seniority gate. Defaults are derived from the candidate's yearsExperience,
  // but the chat can override them (e.g. a user deliberately targeting a stretch
  // level). maxYearsRequired = the most years a role may demand and still be
  // shown; dropSeniorTitles = exclude Senior/Staff/Lead/… titles outright.
  maxYearsRequired?: number;
  dropSeniorTitles?: boolean;
  candidateCap?: number; // rows the SQL shortlist returns for the JD gates to cut into; default max(150, 6*topK)
  vectorTopK?: number; // hand-off size to the LLM; default 24 (3 batches of 8)
  // Oldest posting the shortlist will consider, in days. Unset by default: an
  // age bound changes what the matcher returns, which belongs to the
  // match-quality plan, not here. Measured costs are documented next to
  // IMPLAUSIBLE_POSTED_BEFORE.
  maxPostingAgeDays?: number;
  // Selection is now score-threshold-based, not a fixed top-N: every candidate
  // the LLM scores >= minScore is returned (real fit, whatever the count),
  // relaxed to minScoreFallback if that's too sparse to be useful, capped at
  // maxResults so a search can't return an unreasonably huge list.
  minScore?: number; // default 70
  minScoreFallback?: number; // default 60; used only if minScore yields < minResultsBeforeFallback
  minResultsBeforeFallback?: number; // default 5
  maxResults?: number; // hard cap on returned results; default 40
  verifyLinks?: boolean; // live-check the final apply URLs; default true
  // The caller's own provider keys (SCALE-PLAN D.1). Passed through to the
  // Stage-3 re-rank so a BYOK user's search runs on their quota, which is what
  // makes the search-quota exemption in lib/usage/quota.ts truthful.
  caller?: CallerKeys;
  log?: (msg: string) => void;
}

// ---------------------------------------------------------------------------
// Stage 1 — rule filter
// ---------------------------------------------------------------------------

// Title keywords per target role. Deliberately broad (recall over precision):
// this stage only narrows the pool, the LLM re-rank does the real judgment.
// Every list includes generic SWE terms so a role-focused search still surfaces
// plain "Software Engineer" openings.
const ROLE_KEYWORDS: Record<string, string[]> = {
  fde: [
    "forward deployed",
    "forward-deployed",
    "solutions engineer",
    "solution engineer",
    "implementation engineer",
    "deployment engineer",
    "field engineer",
    "sales engineer",
    "customer engineer",
    "applied engineer",
    "software engineer",
  ],
  "full-stack": [
    "full stack",
    "full-stack",
    "fullstack",
    "software engineer",
    "software developer",
    "product engineer",
    "web developer",
    "application engineer",
    "founding engineer",
    "sde",
  ],
  ai: [
    "ai engineer",
    "ml engineer",
    "machine learning",
    "applied ai",
    "applied ml",
    "llm",
    "nlp",
    "genai",
    "generative ai",
    "research engineer",
    "data scientist",
    "ai/ml",
    "software engineer",
  ],
  frontend: [
    "frontend",
    "front end",
    "front-end",
    "ui engineer",
    "react",
    "web developer",
    "product engineer",
    "software engineer",
  ],
  backend: [
    "backend",
    "back end",
    "back-end",
    "platform engineer",
    "infrastructure engineer",
    "api engineer",
    "systems engineer",
    "distributed systems",
    "software engineer",
  ],
};

// "any"/"all"/empty means the user wants every kind of role surfaced, not just
// engineering — the title filter is skipped entirely in that case.
function isAnyRole(roleFocus: string): boolean {
  return ["any", "all", "anything", "", "everything"].includes(roleFocus.trim().toLowerCase());
}

function roleKeywords(roleFocus: string): string[] {
  const key = roleFocus.trim().toLowerCase();
  const preset = ROLE_KEYWORDS[key];
  if (preset) return preset;
  // Unknown role: search the raw phrase plus generic engineering terms so we
  // never return an empty pool just because the label wasn't in the table.
  return [key, "software engineer", "software developer", "engineer"];
}

// Titles that signal a role above an early-career candidate. Word-boundary
// matched so "sr" won't hit "SRE", "lead" won't hit "leadership", etc.
const SENIOR_TITLE_RX =
  "\\y(senior|sr|staff|principal|lead|director|head|vp|architect|distinguished|manager|mgr|iii|iv)\\y";

// Free-text locations are messy ("San Francisco, CA", "Remote - USA",
// "World Wide - Remote", "Bengaluru"). Matching is done with Postgres ~* on the
// raw location string plus the is_remote flag.
//
// A "local" search means "roles I could actually take from where I live", which
// requires knowing which cities count as that candidate's country. There is no
// worldwide city dataset here and inventing one would be worse than admitting
// the limit — so this is an extension point with one country filled in. Add a
// row to widen coverage; anything unlisted degrades gracefully below.
const COUNTRY_LOCATION_PATTERNS: Record<string, string> = {
  india:
    "india|bangalore|bengaluru|pune|mumbai|delhi|hyderabad|gurgaon|gurugram|noida|chennai|kolkata|ahmedabad|jaipur",
};

const GLOBAL_REMOTE_RX = "world ?wide|anywhere|globally|global remote|remote - global";
const REMOTE_SQL_RX = `remote|${GLOBAL_REMOTE_RX}`;

// Postgres ~* takes a regex, so anything derived from user text must have its
// metacharacters neutered or a stray "(" becomes a query error.
//
// This is a REGEX escape and nothing more. It does not make a string safe to
// concatenate into SQL — it does not touch the single quote. Every caller must
// pass the result to Postgres as a bound parameter, never through sql.raw().
// See locationCondition below, where doing exactly that was a live SQL
// injection: `escapeRx` was applied to the candidate's own free-text location
// and the result was pasted inside a quoted SQL literal, so a resume whose
// location contained an apostrophe closed the literal early.
function escapeRx(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Which country pattern (if any) covers this candidate's free-text location.
function localPatternFor(profileLocation: string | null): string | null {
  if (!profileLocation) return null;
  const hay = profileLocation.toLowerCase();

  for (const [country, rx] of Object.entries(COUNTRY_LOCATION_PATTERNS)) {
    // Match either the country name or any of its listed cities, so both
    // "Pune, India" and a bare "Pune" resolve.
    if (hay.includes(country) || new RegExp(`\\b(${rx})\\b`).test(hay)) return rx;
  }

  // Unlisted country: fall back to the raw location text. Narrower than a real
  // country map (a "Lisbon" candidate won't see "Porto" roles) but it never
  // shows an onsite role on the wrong continent, which is the failure that
  // actually wastes someone's time.
  const token = hay.split(/[,/|]/)[0].trim();
  return token.length >= 3 ? escapeRx(token) : null;
}

function locationCondition(pref: LocationPref, profileLocation: string | null): SQL | undefined {
  switch (pref) {
    case "anywhere":
      return undefined;
    case "remote":
      // Bound parameter, not sql.raw. REMOTE_SQL_RX is a module constant and so
      // was never itself dangerous, but the raw form is the pattern that made
      // the injection below possible — one interpolation that looks identical
      // to its neighbours and happens to carry user text. `~*` takes the
      // pattern as an ordinary text operand, so binding costs nothing.
      return sql`(${jobs.isRemote} = true OR ${jobs.location} ~* ${REMOTE_SQL_RX})`;
    case "local": {
      // Keep roles in the candidate's own country plus any remote role
      // (feasibility of a country-locked remote is left to the LLM to flag),
      // but drop onsite roles elsewhere — someone in Pune can't take an
      // SF-onsite job. That exclusion is exactly the point of this filter.
      const localRx = localPatternFor(profileLocation);
      if (!localRx) {
        // Location unknown: there is nothing to filter on, and guessing would
        // silently hide good roles. Show everything and let the re-rank flag
        // feasibility instead.
        return undefined;
      }
      // `localRx` is the one interpolation here carrying USER TEXT: it falls
      // back to the candidate's own free-text location, which is LLM-extracted
      // from the resume they uploaded. Under the previous `'${sql.raw(...)}'`
      // form that was a SQL injection — escapeRx neutralises regex
      // metacharacters but not the apostrophe, so a location of
      // `Pune' OR 1=1 --` closed the literal and appended to the WHERE clause
      // of a query against a database that also holds every user's resume text
      // and, since Phase D, their encrypted provider keys. Bound now.
      return sql`(${jobs.location} ~* ${localRx} OR ${jobs.isRemote} = true OR ${jobs.location} ~* ${REMOTE_SQL_RX})`;
    }
  }
}

function teamSizeCondition(bucket: TeamSizeBucket | undefined): SQL | undefined {
  // NULL team size is always kept — 335 job-bearing companies have unknown team
  // size (many are exactly the early-stage ones we care about); excluding them
  // would throw away recall for no reason.
  switch (bucket) {
    case "lt10":
      return sql`(${companies.teamSize} IS NULL OR ${companies.teamSize} < 10)`;
    case "10-50":
      return sql`(${companies.teamSize} IS NULL OR (${companies.teamSize} >= 10 AND ${companies.teamSize} < 50))`;
    case "50-200":
      return sql`(${companies.teamSize} IS NULL OR (${companies.teamSize} >= 50 AND ${companies.teamSize} < 200))`;
    case "any":
    case undefined:
      return undefined;
  }
}

// 484 active rows carry a posted_at somewhere around the Unix epoch — bad data
// from a source parser, not a real posting date. They were harmless while the
// old query ordered by `posted_at desc` and cut at 1500, because a 1970 date
// sorts last and never reached the ranking. Ranking over the whole corpus makes
// them reachable: one showed up at rank 17 of a real "any role" search, dated
// 20,659 days ago. Excluding an impossible date is a data-validity guard, not a
// freshness policy — the age at which a REAL posting stops being worth showing
// is a match-quality question, deliberately left to `maxPostingAgeDays` and the
// separate match-quality plan (see below).
const IMPLAUSIBLE_POSTED_BEFORE = "1990-01-01";

// Bounding the shortlist by posting age was measured and deliberately NOT made
// the default, even though the numbers look tempting in isolation: against the
// real corpus a 180-day bound changes a broad search's top-24 mean cosine by
// 0.0001 (0.4306 vs 0.4307) while dropping the oldest result to 164 days.
//
// It is not free, though — that measurement was taken on a broad search, where
// the old path's recency cap was already hiding old postings. On NARROW
// searches the old path had no age bound at all, and adding one moves 6-14 of
// the top 24. That is a change to what the matcher returns, which SCALE-PLAN
// scopes to the match-quality plan rather than to this phase. The knob and the
// numbers are here for whoever writes that plan: 90 days costs -0.6% mean
// cosine, 30 days costs -5.5%.

// The rule filter's WHERE clause, shared so the shortlist query and anything
// that needs to count against the same population cannot drift apart.
function matchConditions(
  opts: MatchOptions,
  dropSeniorTitles: boolean,
  profileLocation: string | null,
): SQL[] {
  // Skip the title filter entirely for an "any" role search (show all job types).
  const roleCond = isAnyRole(opts.roleFocus)
    ? undefined
    : or(...roleKeywords(opts.roleFocus).map((k) => ilike(jobs.title, `%${k}%`)));

  const conds: (SQL | undefined)[] = [
    eq(jobs.isActive, true),
    // Was a JS skip-and-count inside vectorRank. As a SQL condition it also
    // keeps unembedded rows from occupying slots in the LIMIT below, which
    // matters now that the LIMIT is the whole ranking window rather than a
    // 1500-row pool the ranking then searched.
    isNotNull(jobs.embedding),
    sql`${jobs.postedAt} > ${IMPLAUSIBLE_POSTED_BEFORE}::timestamptz`,
    opts.maxPostingAgeDays === undefined
      ? undefined
      : sql`${jobs.postedAt} > now() - make_interval(days => ${opts.maxPostingAgeDays}::int)`,
    roleCond,
    locationCondition(opts.locationPref, profileLocation),
    teamSizeCondition(opts.teamSizeBucket),
  ];
  if (dropSeniorTitles) {
    // Bound, like the two above. A constant today; the point is that no
    // interpolation in this file pastes a pattern into a quoted literal, so
    // there is no safe-looking template left for the next one to copy.
    conds.push(sql`${jobs.title} !~* ${SENIOR_TITLE_RX}`);
  }
  if (opts.excludeJobIds && opts.excludeJobIds.length > 0) {
    conds.push(notInArray(jobs.id, opts.excludeJobIds));
  }
  return conds.filter((c): c is SQL => c !== undefined);
}

// Stages 1 and 2 in one query: rule filter, then cosine rank, then LIMIT — all
// in Postgres.
//
// This replaces a rule filter that selected up to 1500 whole job rows —
// INCLUDING every `description` and every 1024-dim `embedding` — and then
// looped cosine similarity over them in JavaScript. Measured on the real corpus
// before the change, one search pulled between 0.6 MB and 22.5 MB out of the
// database (an "any role" search was the 22.5 MB case) against a 5 GB/month
// free egress allowance, which is a few hundred searches a month for the whole
// site. Ranking where the data already lives sends the vectors nowhere.
//
// The ordering is EXACT, not approximate.
//
// SCALE-PLAN Phase D.4 asks for an `hnsw (embedding vector_cosine_ops)` index
// here. It is deliberately NOT part of this change, on measurements taken
// against the live corpus (15,514 active embedded rows):
//
//   - The egress this stage exists to fix is already fixed without it. The win
//     comes from not shipping 1500 descriptions and 1500 embeddings to the app,
//     not from how Postgres finds the top 150: 8.35 MB -> 0.64 MB per search,
//     measured over 18 real profile/search combinations. An index changes that
//     number by nothing.
//   - Exact ordering is not slow enough to matter. EXPLAIN ANALYZE puts the
//     full scan at ~100 ms server-side, filtered or broad, inside a search turn
//     whose LLM re-rank alone is ~9 s cold. An approximate index would trade a
//     recall risk for roughly 1% of the turn.
//   - It cannot even be built through this app's connection string. DATABASE_URL
//     is Supabase's TRANSACTION pooler (see lib/db.ts), where `SET` does not
//     survive to the next statement — verified: `SET
//     max_parallel_maintenance_workers = 0` followed by `SHOW` returns nothing.
//     So the build cannot be forced serial, and the parallel one dies on the
//     free tier: "could not resize shared memory segment to 265318816 bytes: No
//     space left on device". Building it needs a session-mode connection.
//   - It is not free on disk. ~4.2 KB/row for 1024 dims at the default m=16 is
//     roughly 65 MB, against a `jobs` table already at 248 MB of a 500 MB
//     free-tier database.
//
// If the corpus grows enough that ~100 ms becomes ~1 s, revisit it — with a
// direct connection, a serial build, and a recall check against this exact
// path, which is the baseline it would have to match.
//
// One deliberate behaviour change comes with it. The old query ordered by
// `posted_at desc` and cut at 1500 BEFORE ranking, so on a broad search the
// vector stage only ever saw the 1500 freshest matching rows and a better
// semantic match outside that window was invisible. That cap existed to bound
// the egress this function just removed, so it is gone: ranking now runs over
// every row matching the filter, and recency stops silently overriding fit.
async function shortlistByVector(
  opts: MatchOptions,
  dropSeniorTitles: boolean,
  profileLocation: string | null,
  profileEmbedding: number[],
  limit: number,
): Promise<Ranked[]> {
  // pgvector's text input form. Sent as a bound parameter, so ~20 KB goes UP
  // per search — the direction that is not metered.
  const vec = sql`${`[${profileEmbedding.join(",")}]`}::vector`;
  // Written once and used as both the sort key and an output column, so
  // Postgres evaluates it once per row rather than twice.
  const distance = sql<number>`${jobs.embedding} <=> ${vec}`;

  const rows = await db
    .select({
      jobId: jobs.id,
      title: jobs.title,
      description: jobs.description,
      location: jobs.location,
      isRemote: jobs.isRemote,
      salaryMin: jobs.salaryMin,
      salaryMax: jobs.salaryMax,
      applyUrl: jobs.applyUrl,
      source: jobs.source,
      companyName: companies.name,
      teamSize: companies.teamSize,
      ycBatch: companies.ycBatch,
      distance,
    })
    .from(jobs)
    .innerJoin(companies, eq(jobs.companyId, companies.id))
    .where(and(...matchConditions(opts, dropSeniorTitles, profileLocation)))
    .orderBy(distance)
    .limit(limit);

  return rows.map(({ distance: d, ...cand }) => ({
    cand: cand as Candidate,
    // `<=>` is cosine DISTANCE (1 - similarity). Everything downstream — the
    // log line, the rerank prompt, `RankedMatch.vectorScore` — speaks
    // similarity, which is also what the JS `cosine()` returned.
    vectorScore: 1 - Number(d),
  }));
}

// ---------------------------------------------------------------------------
// Stage 4 — apply-link liveness (drop same-day closures)
// ---------------------------------------------------------------------------

async function linkIsDead(url: string): Promise<boolean> {
  const attempt = async (method: "HEAD" | "GET") => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(url, { method, redirect: "follow", headers: UA, signal: ctrl.signal });
      return res.status;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    let status = await attempt("HEAD");
    if (status === 405 || status === 501) status = await attempt("GET"); // HEAD not allowed
    // Only treat a definitive "gone" as dead. A transient network/5xx blip
    // should not silently drop a real opening.
    return status === 404 || status === 410;
  } catch {
    return false; // timeout / DNS hiccup — keep it rather than false-drop
  }
}

async function verifyApplyLinks(matches: RankedMatch[], log: (m: string) => void): Promise<RankedMatch[]> {
  const flags = await mapLimit(matches, 8, async (m) =>
    m.applyUrl ? await linkIsDead(m.applyUrl) : false,
  );
  const kept = matches.filter((_, i) => !flags[i]);
  const dropped = matches.length - kept.length;
  if (dropped > 0) log(`  dropped ${dropped} result(s) with dead apply links`);
  return kept;
}

// How many rerank batches may be in flight at once. Batching alone doesn't fix
// a TPM cap: firing every batch in parallel spends all their tokens inside the
// same minute, which is what the cap actually measures. Two in flight keeps a
// Groq-served rerank under 8k TPM.
const RERANK_CONCURRENCY = 2;
// The most the whole stage may take. A search runs inside a 45s chat turn that
// needs about 15s before this stage and 5s after it, and batches that wait for
// a rate limit one after another could otherwise run past the end, losing the
// scores already in hand. A batch still waiting at this point is dropped.
// Measured 2026-12-10: the stage took 9s and 20s in two runs.
const RERANK_BUDGET_MS = 25_000;

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

export async function runMatch(profile: MatchProfile, opts: MatchOptions): Promise<RankedMatch[]> {
  const log = opts.log ?? (() => {});
  const minScore = opts.minScore ?? 70;
  const minScoreFallback = opts.minScoreFallback ?? 60;
  const minResultsBeforeFallback = opts.minResultsBeforeFallback ?? 5;
  const maxResults = opts.maxResults ?? 40;
  // Fewer candidates handed to the LLM means fewer batches means fewer API
  // calls — the cheapest lever for making a fixed free-tier quota stretch
  // further, since job re-rank is the single heaviest task in the app (see
  // RERANK_BATCH_SIZE). 24 = 3 batches instead of 5 at RERANK_BATCH_SIZE=8,
  // while Stage 2's cosine ranking already did the hard work of surfacing the
  // strongest candidates first, so the cut mostly trims the pool's weak tail.
  const topK = opts.vectorTopK ?? 24;

  // Seniority gate, derived from the candidate's years unless the caller
  // overrode it.
  const seniority = seniorityDefaults(profile.yearsExperience);
  const maxYears = opts.maxYearsRequired ?? seniority.maxYears;
  const dropSeniorTitles = opts.dropSeniorTitles ?? seniority.dropSeniorTitles;

  // The two JD gates below read the full description, and neither is faithfully
  // expressible in SQL — requiredYears() is a context-window scan over every
  // "N years" mention, not a regex match. So they still run in JS, which means
  // the SQL shortlist has to hand back MORE than topK rows for them to cut
  // into. Measured on the real corpus, the two gates together drop ~37% of a
  // filtered pool, so 6x topK leaves a wide margin over the ~1.6x that implies.
  //
  // The window is the thing that bounds egress now, in place of the old
  // 1500-row candidate cap: ~150 descriptions instead of up to 1500 rows of
  // description AND embedding.
  const window = opts.candidateCap ?? Math.max(150, topK * 6);

  const gate = (rows: Ranked[]) => applyJdGates(rows, maxYears, profile.isCurrentStudent);

  log("Stages 1+2 — rule filter and vector rank (SQL)");
  let shortlist = await shortlistByVector(
    opts,
    dropSeniorTitles,
    profile.location,
    profile.embedding,
    window,
  );
  let { kept, yearsDropped, enrollmentDropped } = gate(shortlist);

  // The one case the window can get wrong: a search where the gates happen to
  // eat almost everything near the top of the ranking. The old path could not
  // hit this because it gated the whole 1500-row pool before ranking it. Only
  // worth a second query when the first one actually filled its window — if it
  // came back short, there is nothing further down to find.
  if (kept.length < topK && shortlist.length === window) {
    const widened = window * 4;
    log(`  only ${kept.length} of ${window} survived the JD gates — widening to ${widened}`);
    shortlist = await shortlistByVector(
      opts,
      dropSeniorTitles,
      profile.location,
      profile.embedding,
      widened,
    );
    ({ kept, yearsDropped, enrollmentDropped } = gate(shortlist));
  }

  log(
    `  ${shortlist.length} ranked, ${kept.length} survived gates (role='${opts.roleFocus}', loc='${opts.locationPref}', team='${opts.teamSizeBucket ?? "any"}', maxYears=${maxYears}, seniorTitlesDropped=${dropSeniorTitles}; ${yearsDropped} dropped by JD years gate, ${enrollmentDropped} dropped by active-enrollment gate)`,
  );

  const ranked = kept.slice(0, topK);
  log(
    `  top ${ranked.length} by cosine (best=${ranked[0]?.vectorScore.toFixed(3) ?? "n/a"}, worst=${ranked[ranked.length - 1]?.vectorScore.toFixed(3) ?? "n/a"})`,
  );
  if (ranked.length === 0) return [];

  log("Stage 3 — LLM re-rank");
  const batches = chunk(ranked, RERANK_BATCH_SIZE);
  // Each batch's failure is isolated HERE, inside the mapper, rather than
  // letting it reject mapLimit's Promise.all. mapLimit itself has no
  // isolation — one rejected call kills every other in-flight batch too — and
  // until 2026-08-19 that meant a single provider hiccup on one batch of 8
  // could throw out of runMatch entirely, uncaught, all the way out of
  // searchJobs's tool call. The AI SDK then hands that raw exception to the
  // MODEL as the tool's result (verified against node_modules/ai/dist/index.js's
  // executeToolCall), and a live turn showed exactly what a model does with an
  // unexplained raw failure: it improvised an excuse and recommended the user
  // search a competitor's site instead — see the incident writeup on
  // looksLikeQuotaOrServerError in lib/llm/index.ts.
  //
  // A failed batch returns zero matches rather than aborting the search: with
  // 3 batches of 8, losing one still returns real results for the other 16,
  // a graceful degradation in the same spirit as hardenResumeFacts's
  // non-fatal design. Logged server-side only, so a provider hiccup is
  // visible to us without costing the user their whole search.
  let failedBatches = 0;
  const deadline = AbortSignal.timeout(RERANK_BUDGET_MS);
  const batchResults = await mapLimit(batches, RERANK_CONCURRENCY, async (batch) => {
    try {
      return await extractStructured({
        task: "rerank",
        prompt: rerankPrompt(profile, batch),
        schema: rerankSchema,
        // Same profile scored against the same batch of jobs is the same
        // question — a real possibility since re-running a search minutes apart
        // (or from a second tab) reuses the exact same Stage-2 shortlist. Short TTL because the underlying job pool changes
        // as the harvester runs and postings close — defined in lib/llm/cache.ts
        // because scripts/sweep-llm-cache.ts deletes on the same number and the
        // two must not drift apart.
        cacheTtlMs: CACHE_TTL_MS.rerank,
        cacheScope: opts.userId,
        caller: opts.caller,
        signal: deadline,
      });
    } catch (err) {
      failedBatches++;
      console.error("[match] rerank batch failed, dropping it from this search:", err);
      return { matches: [] };
    }
  });
  // Losing some batches degrades a search; losing all of them is a provider
  // outage. Returning [] would report "no matches" and keep the search charged.
  if (batches.length > 0 && failedBatches === batches.length) {
    throw new Error(`All ${batches.length} rerank batch(es) failed.`);
  }
  log(
    `  LLM scored ${batches.length} batch(es) of up to ${RERANK_BATCH_SIZE} jobs each` +
      (failedBatches > 0 ? ` (${failedBatches} batch(es) failed and were dropped)` : ""),
  );

  const scored = mapBatchScores(batches, batchResults, ranked);
  const selected = selectByThreshold(scored, {
    minScore,
    minScoreFallback,
    minResultsBeforeFallback,
    maxResults,
  });
  log(`  ${selected.matched} match(es) >= ${selected.usedThreshold} (of ${scored.length} scored)`);
  let out = selected.results;

  if (opts.verifyLinks ?? true) {
    log("Stage 4 — apply-link liveness check");
    out = await verifyApplyLinks(out, log);
  }
  return out;
}
