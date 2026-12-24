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
//   3. LLM re-rank        — scores the top 24 (in token-safe batches, see
//        RERANK_BATCH_SIZE) on true-capability overlap (real experience first,
//        projects second), requirement/seniority match, location
//        feasibility and hiring-signal strength -> every job that scores above
//        a threshold is returned (not a fixed top-N) with leadProof/gaps/
//        rationale.
//   4. Link liveness      — HEAD-check the apply URLs the harvester has not
//        confirmed in the last day, and drop the dead ones.
//
// All LLM/embedding traffic goes through lib/llm (the one choke point).

import { db } from "@/lib/db";
import { jobs, companies } from "@/db/schema";
import { and, count, eq, gt, or, ilike, sql, notInArray, isNotNull, isNull, lte, type SQL } from "drizzle-orm";
import { extractStructured, type CallerKeys } from "@/lib/llm";
import { CACHE_TTL_MS } from "@/lib/llm/cache";
import {
  mapLimit,
  UA,
  INDIA_PLACES,
  regionsOf,
  RERANK_BATCH_SIZE,
  applyJdGates,
  jobEmbeddingText,
  requiredYears,
  requiresActiveEnrollment,
  rerankAndSelect,
  rerankPrompt,
  rerankSchema,
  RERANK_PROMPT_ID,
  resolveMatchOptions,
  type Candidate,
  type MatchOptionOverrides,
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

// The numeric overrides (seniority gate, sizes, score thresholds) and their
// defaults are resolveMatchOptions in packages/core.
export interface MatchOptions extends MatchOptionOverrides {
  // Whose search this is. The re-rank prompt carries their profile, so cached
  // scores are only ever served back to them. Scripts pass "script".
  userId: string;
  roleFocus: string; // 'fde' | 'full-stack' | 'ai' | 'frontend' | 'backend' | free text
  locationPref: LocationPref;
  teamSizeBucket?: TeamSizeBucket;
  excludeJobIds?: string[]; // already-applied jobs (Phase 5 wires the tracker in)
  // Oldest posting the shortlist will consider, in days. Unset by default: an
  // age bound changes what the matcher returns, which belongs to the
  // match-quality plan, not here. Measured costs are documented next to
  // IMPLAUSIBLE_POSTED_BEFORE.
  maxPostingAgeDays?: number;
  /** Only jobs the harvester first saw after this. */
  firstSeenAfter?: Date;
  /** Ends with the chat turn that asked, so a stopped search spends no more. */
  signal?: AbortSignal;
  verifyLinks?: boolean; // live-check the final apply URLs; default true
  /** Told what the search is doing, in words the person searching can read. */
  onStep?: (message: string) => void;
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
// the limit: India is listed (packages/core), anything else degrades below.

const INTERNSHIP_TITLE_RX = "\\y(intern|interns|internship|internships|working student|werkstudent|werkstudentin)\\y";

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
  // "Pune, India" and a bare "Pune" both mean the whole country. \y is a word
  // boundary in Postgres: without it "india" also finds Indianapolis.
  if (regionsOf(profileLocation)[0] === "india") return `\\y(${INDIA_PLACES})\\y`;

  // Unlisted country: fall back to the raw location text. Narrower than a real
  // country map (a "Lisbon" candidate won't see "Porto" roles) but it never
  // shows an onsite role on the wrong continent, which is the failure that
  // actually wastes someone's time.
  const token = profileLocation.toLowerCase().split(/[,/|]/)[0].trim();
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

// The two JD gates the harvester precomputes (@starthunt/core gates). A row it
// has not reached has NULLs here, passes, and is gated in JS like before.
export type JdGateValues = { maxYears: number; isCurrentStudent: boolean; dropInternships?: boolean };

// The rule filter's WHERE clause, shared so the shortlist query and anything
// that needs to count against the same population cannot drift apart.
function matchConditions(
  opts: MatchOptions,
  dropSeniorTitles: boolean,
  profileLocation: string | null,
  gates?: JdGateValues,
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
    opts.firstSeenAfter ? gt(jobs.firstSeenAt, opts.firstSeenAfter) : undefined,
    locationCondition(opts.locationPref, profileLocation),
    teamSizeCondition(opts.teamSizeBucket),
    // The same opening from a second source, and links the harvester found closed.
    isNull(jobs.duplicateOf),
    sql`${jobs.linkStatus} is distinct from 'dead'`,
    // Rounded down because the column is an integer: Postgres rejects "3.5".
    gates && or(isNull(jobs.requiredYears), lte(jobs.requiredYears, Math.floor(gates.maxYears))),
    // `is not true` keeps NULL, which `<> true` would drop.
    gates && !gates.isCurrentStudent ? sql`${jobs.requiresEnrollment} is not true` : undefined,
  ];
  if (dropSeniorTitles) {
    // Bound, like the two above. A constant today; the point is that no
    // interpolation in this file pastes a pattern into a quoted literal, so
    // there is no safe-looking template left for the next one to copy.
    conds.push(sql`${jobs.title} !~* ${SENIOR_TITLE_RX}`);
  }
  if (gates?.dropInternships && !gates.isCurrentStudent && !/intern/i.test(opts.roleFocus)) {
    conds.push(sql`${jobs.title} !~* ${INTERNSHIP_TITLE_RX}`);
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
export async function shortlistByVector(
  opts: MatchOptions,
  dropSeniorTitles: boolean,
  profileLocation: string | null,
  profileEmbedding: number[],
  limit: number,
  gates?: JdGateValues,
): Promise<(Ranked & { linkFresh: boolean })[]> {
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
      // Seen on its board, or checked, within a day: no need to ask again.
      linkFresh: sql<boolean>`coalesce(${jobs.linkStatus} = 'ok' and ${jobs.linkCheckedAt} > now() - interval '24 hours', false)`,
      distance,
    })
    .from(jobs)
    .innerJoin(companies, eq(jobs.companyId, companies.id))
    .where(and(...matchConditions(opts, dropSeniorTitles, profileLocation, gates)))
    .orderBy(distance)
    .limit(limit);

  return rows.map(({ distance: d, linkFresh, ...cand }) => ({
    cand: cand as Candidate,
    linkFresh,
    // `<=>` is cosine DISTANCE (1 - similarity). Everything downstream — the
    // log line, the rerank prompt, `RankedMatch.vectorScore` — speaks
    // similarity, which is also what the JS `cosine()` returned.
    vectorScore: 1 - Number(d),
  }));
}

/** How many jobs the same filters let through, without ranking them. */
export async function countShortlist(
  opts: MatchOptions,
  dropSeniorTitles: boolean,
  profileLocation: string | null,
  gates?: JdGateValues,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(jobs)
    .innerJoin(companies, eq(jobs.companyId, companies.id))
    .where(and(...matchConditions(opts, dropSeniorTitles, profileLocation, gates)));
  return row.n;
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

async function verifyApplyLinks(
  matches: RankedMatch[],
  fresh: Set<string>,
  log: (m: string) => void,
): Promise<RankedMatch[]> {
  const flags = await mapLimit(matches, 8, async (m) =>
    m.applyUrl && !fresh.has(m.jobId) ? await linkIsDead(m.applyUrl) : false,
  );
  log(`  ${matches.filter((m) => m.applyUrl && !fresh.has(m.jobId)).length} of ${matches.length} link(s) needed a live check`);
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
  const { topK, window, maxYears, dropSeniorTitles, dropInternships, ...selection } = resolveMatchOptions(
    profile.yearsExperience,
    opts,
  );

  const seeker = {
    location: profile.location,
    languages: profile.languages ?? [],
    searchPref: opts.locationPref,
  };
  const gate = (rows: Ranked[]) => applyJdGates(rows, maxYears, profile.isCurrentStudent, seeker);

  const jdGates = { maxYears, isCurrentStudent: profile.isCurrentStudent, dropInternships };

  log("Stages 1+2: rule filter and vector rank (SQL)");
  let shortlist = await shortlistByVector(
    opts,
    dropSeniorTitles,
    profile.location,
    profile.embedding,
    window,
    jdGates,
  );
  let { kept, yearsDropped, enrollmentDropped, ineligible } = gate(shortlist);

  // The one case the window can get wrong: a search where the gates happen to
  // eat almost everything near the top of the ranking. The old path could not
  // hit this because it gated the whole 1500-row pool before ranking it. Only
  // worth a second query when the first one actually filled its window — if it
  // came back short, there is nothing further down to find.
  if (kept.length < topK && shortlist.length === window) {
    const widened = window * 4;
    log(`  only ${kept.length} of ${window} survived the JD gates, widening to ${widened}`);
    shortlist = await shortlistByVector(
      opts,
      dropSeniorTitles,
      profile.location,
      profile.embedding,
      widened,
      jdGates,
    );
    ({ kept, yearsDropped, enrollmentDropped, ineligible } = gate(shortlist));
  }

  log(
    `  ${shortlist.length} ranked, ${kept.length} survived gates (role='${opts.roleFocus}', loc='${opts.locationPref}', team='${opts.teamSizeBucket ?? "any"}', maxYears=${maxYears}, seniorTitlesDropped=${dropSeniorTitles}; ${yearsDropped} dropped by JD years gate, ${enrollmentDropped} dropped by active-enrollment gate; ${ineligible.language} for language, ${ineligible.office} for office days, ${ineligible.region} for region)`,
  );

  const ranked = kept.slice(0, topK);
  log(
    `  top ${ranked.length} by cosine (best=${ranked[0]?.vectorScore.toFixed(3) ?? "n/a"}, worst=${ranked[ranked.length - 1]?.vectorScore.toFixed(3) ?? "n/a"})`,
  );
  if (ranked.length === 0) return [];

  log("Stage 3: LLM re-rank");
  opts.onStep?.(`Reading the ${ranked.length} closest jobs`);
  // A failed batch returns zero matches rather than aborting the search: with
  // 3 batches of 8, losing one still returns real results for the other 16.
  // Until 2026-08-19 one provider hiccup on one batch threw out of searchJobs,
  // and the model, handed that raw exception as the tool result, improvised an
  // excuse and sent the user to a competitor's site (see the incident writeup
  // on looksLikeQuotaOrServerError in lib/llm/index.ts). Losing every batch is
  // an outage, and rerankAndSelect throws so the search is refunded.
  const budget = AbortSignal.timeout(RERANK_BUDGET_MS);
  const deadline = opts.signal ? AbortSignal.any([opts.signal, budget]) : budget;
  const selected = await rerankAndSelect(
    profile,
    ranked,
    (prompt) =>
      extractStructured({
        task: "rerank",
        promptId: RERANK_PROMPT_ID,
        prompt,
        schema: rerankSchema,
        // Same profile scored against the same batch of jobs is the same
        // question — a real possibility since re-running a search minutes apart
        // (or from a second tab) reuses the exact same Stage-2 shortlist. Short
        // TTL because the underlying job pool changes as the harvester runs and
        // postings close — defined in lib/llm/cache.ts because
        // scripts/sweep-llm-cache.ts deletes on the same number and the two
        // must not drift apart.
        cacheTtlMs: CACHE_TTL_MS.rerank,
        cacheScope: opts.userId,
        caller: opts.caller,
        signal: deadline,
      }),
    {
      ...selection,
      concurrency: RERANK_CONCURRENCY,
      onBatch: (read) => opts.onStep?.(`Read ${read} of ${ranked.length} jobs`),
      onBatchError: (err) => {
        if (!opts.signal?.aborted) console.error("[match] rerank batch failed, dropping it from this search:", err);
      },
    },
  );
  // Whatever was scored by then has nobody waiting for it.
  opts.signal?.throwIfAborted();
  log(
    `  LLM scored ${selected.batches} batch(es) of up to ${RERANK_BATCH_SIZE} jobs each` +
      (selected.failedBatches > 0 ? ` (${selected.failedBatches} batch(es) failed and were dropped)` : ""),
  );
  log(`  ${selected.matched} match(es) >= ${selection.minScore} (of ${selected.scored.length} scored)`);
  let out = selected.results;

  if (opts.verifyLinks ?? true) {
    log("Stage 4: apply-link liveness check");
    opts.onStep?.("Checking the apply links");
    const fresh = new Set(shortlist.filter((r) => r.linkFresh).map((r) => r.cand.jobId));
    out = await verifyApplyLinks(out, fresh, log);
  }
  return out;
}
