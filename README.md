<img src="docs/logo.svg" width="72" alt="The startHunt logo: a red seal cut by three claw marks">

# startHunt

[![ci](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/ci.yml/badge.svg)](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/ci.yml)
[![codeql](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/codeql.yml/badge.svg)](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/codeql.yml)

**A conversational job-hunting agent for startup roles.** You talk to it like a
friend who happens to be a great recruiter; it reads your resume and GitHub,
searches a live corpus of startup openings harvested straight from company
applicant-tracking systems, and returns roles ranked on what you have actually
built — with the gaps stated plainly.

🌐 **[starthunt-live.vercel.app](https://starthunt-live.vercel.app)** · [status page](https://stats.uptimerobot.com/uajRohhpVr)

Not a job board with a chat box bolted on. Every side effect the agent can cause
— searching, saving a profile, recording an application — goes through a tool
call into audited code. The model chooses *when* to act and how to talk about
it. It never invents results.

---

## What it looks like

| The first screen | How it works |
|---|---|
| ![The first screen: a woodcut tiger and the words let's start hunt](docs/screens/first-screen.webp) | ![How it works: the tiger leaps onto the chat](docs/screens/how-it-works.webp) |
| **A job, opened** | **A drafted message** |
| ![Six roles with match scores, and one opened with why it fits and what is missing](docs/screens/job.webp) | ![An email drafted for that job, ready to copy](docs/screens/draft.webp) |

<p align="center"><img src="docs/screens/phone.webp" width="260" alt="The same job opened on a phone"></p>

The person and companies are made up. The pictures are taken from the built app
by `pnpm --filter web capture:screens --readme`.

---

## The matching pipeline

Four stages. The interesting part is which work happens where, because that
choice is what makes the whole thing affordable on free tiers.

```
profile (resume + GitHub + LinkedIn text)
   │
   ▼
1. RULE FILTER + VECTOR RANK ── one SQL query, in Postgres
      role keywords · location/remote · team size · is_active
      seniority gate · exact cosine over pre-computed pgvector embeddings
   │  ~150 rows out (not 1,500)
   ▼
2. JD GATES ── in JS, because they aren't expressible in SQL
      "N+ years" requirement scan · active-enrollment detection
      required language · office days elsewhere · region limits
   │  drops jobs this person cannot take, before any tokens are spent
   ▼
3. LLM RE-RANK ── batches of 8, concurrency 2
      true-capability overlap · requirement fit · location feasibility
   │  score 0-100 + leadProof + gaps + rationale per role
   ▼
4. LINK LIVENESS ── HEAD-check every apply URL, drop same-day closures
   │
   ▼
every role scoring ≥50 (not a fixed top-N)
```

**Selection is threshold-based, not top-N.** Everything scoring ≥50 comes back,
however many that is, out of the 24 jobs scored. If the corpus has three good
matches for you, you get three. The bar was 70, relaxed to 60, until the eval
below showed it was hiding about half of the good jobs.

### Does it rank well?

Measured against 235 grades: 4 made-up candidates and real postings
(`apps/web/eval/`). The grades were drafted by a model under written rules and
accepted by one person without changes. precision@10 is how many of 10 slots
hold a job worth applying to; nDCG@10 also rewards putting the better job higher.

| Setup | precision@10 | nDCG@10 |
|---|---|---|
| Vector similarity only | 0.325 | 0.441 |
| Vector order plus all gates, no re-rank | 0.600 | 0.685 |
| **What ships:** gates, re-rank in mixed batches, bar of 50 | 0.675 | 0.685 |
| The same with bge-m3 embeddings instead of Cohere | 0.475 | 0.468 |

What it says, including the part that is not flattering:

- **The gates did most of the work**, and they cost no tokens.
- **The re-rank adds some precision but no better order** (0.600 to 0.675, nDCG
  unchanged). Four candidates is too few to be sure of either.
- **The re-rank is noisy**: the same job scored twice differs by 8 to 10 points.
- **The cheaper embedding model lost**, so search stayed on Cohere
  ([ADR 4](docs/adr/0004-keep-cohere-embeddings.md)).
- The gates were written while looking at the first 96 grades, so expect them to
  do worse on new jobs.

```bash
pnpm --filter web eval:ranking -- --vector                  # offline, free
pnpm --filter web eval:ranking -- --replay cohere-wide cohere-wide2  # offline, from saved model answers
pnpm --filter web eval:ranking -- --cutoffs gated gated2    # offline, other score bars
pnpm --filter web eval:ranking -- --run mylabel             # live, about 30-45k tokens
```

Every number and its command is in [docs/NUMBERS.md](docs/NUMBERS.md); why the
set is built this way is in [docs/adr/0002-ranking-eval.md](docs/adr/0002-ranking-eval.md).

### Stage 1 is one query on purpose

It used to be two stages: a rule filter that pulled up to 1,500 whole job rows
out of Postgres — every `description` and every 1024-dim `embedding` — and then
looped cosine similarity over them in JavaScript.

Measured against the real corpus, one search moved between 0.6 MB and 22.5 MB out
of the database, against a **5 GB/month** free egress allowance. That is a few
hundred searches a month for the entire site.

Ranking where the data already lives sends the vectors nowhere: **8.35 MB → 0.64
MB per search**, measured across 18 real profile/search combinations.

It also fixed a quieter bug. The old query ordered by `posted_at desc` and cut at
1,500 *before* ranking, so on a broad search the vector stage only ever saw the
1,500 freshest matching rows — a better semantic match outside that window was
invisible. Recency was silently overriding fit.

### The index that is deliberately not there

An `hnsw (embedding vector_cosine_ops)` index is the obvious next move and it is
not in the repo, for four measured reasons against the live corpus (15,514 active
embedded rows):

- **It doesn't fix the problem.** The egress win came from not shipping 1,500
  descriptions to the app, not from how Postgres finds the top 150. An index
  changes that number by nothing.
- **Exact ordering isn't slow enough to matter.** `EXPLAIN ANALYZE` puts the full
  scan at ~100 ms server-side, inside a turn whose LLM re-rank alone is ~9 s cold.
  That's roughly 1% of the turn, traded for a recall risk.
- **It cannot be built through this connection string.** `DATABASE_URL` is
  Supabase's transaction pooler, where `SET` doesn't survive to the next
  statement — so the build can't be forced serial, and the parallel one dies on
  the free tier with `could not resize shared memory segment`.
- **It isn't free on disk.** ~65 MB at 1024 dims, in a 500 MB database. The
  `jobs` table is 156 MB now; it was 282 MB until an unused raw-payload column
  was dropped and the table rewritten (database 299 → 174 MB).

If the corpus grows enough that ~100 ms becomes ~1 s, revisit it — with a direct
connection, a serial build, and a recall check against this exact path as the
baseline it has to match.

---

## Where the jobs come from

A harvester (`apps/harvester`) walks startup company lists, resolves each
company's applicant tracking system, and pulls openings from the ATS directly,
so a posting is a req from the company's own system.

| Company sources | ATS adapters | Also |
|---|---|---|
| Y Combinator · curated accelerators | Greenhouse · Lever · Ashby · Workable · Recruitee | Himalayas (remote) |

A Cloudflare cron Worker starts it once a day in GitHub Actions
([why not a GitHub schedule](docs/adr/0003-harvest-in-github-actions-via-cloudflare-cron.md)),
and a heartbeat monitor ([Healthchecks.io](docs/learn/healthchecks.md)) alerts when a run fails or does not happen.

- **Rate limits are waited out,** and are never read as "this company has no board".
- **One company cannot stop a run:** each has its own error boundary and time limit.
- **The board a company uses is remembered,** so most runs ask once per company.
- **Filters are computed once:** years required and student-only are columns that
  the search filters on in SQL.
- **Closed jobs leave:** gone from the board, a dead or "no longer available" apply
  link, or unseen for a week.
- **One opening, one card:** a feed's copy of a job already on a board is hidden.
- **The free database stays small:** two weeks after a job closes, its text and
  vector are erased, unless a saved match or application points to it.

New jobs are embedded right after the harvest, so a live search reads vectors and
waits on nothing. A second workflow runs every 6 hours: it finishes any embedding
backlog, does the housekeeping (archived conversations, `llm_cache`, usage
counters) and keeps the free database from pausing.

---

## Running an LLM product on free tiers

This is most of the engineering, so it gets stated rather than hidden.

**Every LLM call goes through one choke point** (`packages/llm/`). Callers name a
*task*, never a model. Each task has an ordered chain of provider/model steps,
and each step can hold more than one key:

| Task | Chain |
|---|---|
| `resumeExtraction` | Groq `gpt-oss-120b` → Workers AI `gpt-oss-120b` |
| `rerank` | Groq `gpt-oss-120b` → `gpt-oss-20b` → Workers AI `gpt-oss-120b` |
| `hardening` | Groq `gpt-oss-120b` → Workers AI `gpt-oss-120b` |
| `draftGeneration` | Groq `gpt-oss-120b` → Workers AI `gpt-oss-120b` |
| chat (tool-calling) | Groq `gpt-oss-120b` → `gpt-oss-20b` → Workers AI `gpt-oss-120b` |
| embeddings | Cohere `embed-v4.0` @ 1024-dim |

Keys are the **inner** loop and models the outer one, so a refused or revoked key
is skipped without dropping to a weaker model. Extra keys add no capacity: Groq's
limits are per account, and its terms forbid using several accounts to get past
them.

**A busy model is left, not waited on.** Each call tries the next entry at once,
and only when every one is busy does it wait for the shortest delay a provider
asked for. In chat this happens call by call, so switching model halfway through a
turn does not run the job search a second time.

**A model that just failed is tried last.** A circuit breaker remembers rate
limits, outages and refused keys, and each attempt has a time limit. It only
reorders the chain, so it cannot make a call fail that would have worked
([decision record](docs/adr/0005-llm-router.md), `measure:failover`).

**Groq's free-tier token limit is per *model*, not per key and not per family.**
Measured off the `x-ratelimit` headers: spending 2,977 tokens on `gpt-oss-120b`
moved its remaining-tokens down by exactly that, while the other models moved by
0. Each carries its own 8,000 TPM.

That reframes the app's binding constraint. "8,000 tokens/minute, about one chat
turn per minute for the entire application" is the ceiling of *one model*. Two
of them on the same key and the same account is **16,000 TPM — twice the
capacity, with no new provider, no new account, and nobody's credit card.**

Three more things fall out of the same pressure:

- **A result cache** keyed on `(task, sha256 of the exact prompt)`, with a
  per-task TTL — 6 h for rerank scores, 90 days for resume extraction. Multiplying
  free-tier keys across accounts is exactly what providers ban people for, so
  never re-paying for identical work is the safe lever instead.
- **Bring your own key.** A user can paste their own Groq key;
  their turns then run entirely on their quota and stop being counted. Stored
  AES-256-GCM encrypted, bound to `(user_id, provider)` as additional
  authenticated data, with only the last four characters ever displayed. When a
  caller has a key for a provider it is used **exclusively** — no fallback to the
  shared pool, because the heaviest users are precisely the ones who hit their
  own limit, and falling through would put the heaviest load back on the shared
  quota exactly when it is scarcest, invisibly.
- **Per-user daily quotas in Postgres, not in memory.** Vercel gives every request
  a fresh serverless isolate, so a module-level `Map` would count to one and reset
  — a limiter that works locally and does nothing in production. A composite
  primary key makes check-and-increment a single atomic `INSERT … ON CONFLICT`.

**Every attempt is recorded.** Task, provider, model, prompt version, time taken,
tokens and outcome go to Langfuse as one record per request, failures included.
No prompt, reply, resume or user id is sent. `measure:llm` turns those records
into the failover rate and turn times.

Batch sizing is measured too: 15 jobs per re-rank call came to 8,431 tokens and
was rejected outright against Groq's 8,000 TPM — the original production crash.
Eight lands near 3.2k, so two batches can be in flight and still fit.

---

## Two failures worth reading

**A 402 taught the agent to recommend a competitor.** A provider returned
`Payment Required` (a capacity-tier gate, not a real bill). It wasn't in the
retryable-error list, so the chain threw on the first hop instead of walking it;
Stage 3's concurrent map had no per-batch isolation, so one batch's failure killed
the entire search; the exception escaped the `searchJobs` tool uncaught; and the
AI SDK hands an uncaught tool error straight back to the *model* as the tool's
result. With nothing telling it what a raw failure means, the model improvised —
told a real user their search API "spat a payment required error" and then
recommended they go search Wellfound instead. For a product whose entire point is
its own job database, that is close to the worst failure this codebase can have.
Three separate fixes: recognise 402, isolate each batch, and never let an
exception reach the model raw.

**A SQL injection sat behind an apostrophe.** The "local roles" filter pasted the
candidate's own free-text location into a quoted SQL literal. A regex-escape
helper ran over it first, which neutralises regex metacharacters but *not* the
single quote — so a location of `Pune' OR 1=1 --` closed the literal and appended
to the `WHERE` clause of a query against a database holding every user's resume
text and their encrypted provider keys. Now bound as a parameter, along with two
neighbouring constants that were never dangerous themselves, so no safe-looking
template is left for the next person to copy.

Both are documented at the site of the fix, in the code, rather than in a
changelog nobody opens.

---

## The rest of the system

- **Anonymous-first auth.** Every visitor gets a session immediately and can use
  the product before deciding to sign in; a Google sign-in *upgrades* the same
  account rather than replacing it, with a real merge path for rows created
  before the identity existed.
- **Replies stream, and a dead server loses nothing shown.** Words appear as
  they are written and a search says what it is doing. The turn is saved as it
  goes: cards before they are sent, the words about once a second. With the
  server killed mid-turn 20 times, 18 turns were lost before and none after
  ([decision record](docs/adr/0008-streamed-replies.md), `measure:crash`).
- **Durable conversations with a rolling summary.** Threads persist across
  refreshes. Each turn folds only what newly fell out of the raw context window
  into the summary, tracked by exactly how many messages the summary covers — get
  that count wrong and nothing errors, the agent just quietly forgets things.
  Message order is a `bigserial`, not a timestamp, because `created_at` can tie.
- **Schema changes are migrations, and production is proven to match them.**
  The schema used to be changed by hand-run scripts. It is now a baseline taken
  from production plus numbered drizzle-kit migrations. A script rebuilds an
  empty Postgres from the migrations and compares it with the live database,
  table by table, column by column, index by index: no differences. CI fails a
  pull request that edits the schema without a migration, and a test fails if
  any table has row-level security off (the browser's public key can reach any
  table that does).
- **A daily email, if you turn it on:** new jobs that fit your last search and
  follow-ups that fell due, sent after the harvest, with one-click unsubscribe.
  Job posts that tell the model what to score have those sentences removed first
  ([decision record](docs/adr/0009-daily-email-over-gmail.md)).
- **An application tracker** with xlsx import/export, follow-up reminders, and
  applied-role exclusion from future searches.
- **A first screen that is measured.** It ran a script on every frame and is now
  still art moved by CSS: Lighthouse on a phone profile went from 34 to 83. CI
  holds it to budgets for size, paint time and idle work, and drives the main
  journeys in a browser ([decision record](docs/adr/0010-first-screen-without-script-motion.md)).
- **Outages and use are watched, lightly.** `/api/health` fails when the
  database does, and a monitor calls it. Usage is counted as ten named events
  with no cookie, no recording and no text
  ([what is sent](docs/learn/posthog.md)).
- **A voice that is engineered, not decorated.** The agent talks in short
  replies, picks up Hinglish once you use it, and roasts the market — "entry level, 5 years experience" is fair game
  — because job hunting grinds people down, and an agent that reads the room gets
  talked to more honestly than one that sounds like a careers portal. It never
  touches the user's worth, intelligence, college, or money, and defeat is
  acknowledged plainly before anything else. The system prompt survived a
  token-diet pass with its examples intact: they are what actually hold the voice.

## Stack

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router) · React 19 · TypeScript · Tailwind 4 |
| Data | Supabase Postgres + pgvector · Drizzle ORM · Supabase Storage + Auth |
| AI | Vercel AI SDK v7 · Groq · Cloudflare Workers AI · Cohere embeddings |
| Motion | CSS and the Web Animations API |
| Repo | pnpm workspaces · Turborepo · Vitest |
| Ops | Vercel · GitHub Actions (CI, offline embedding backfill, sweeps) · Sentry · Langfuse · UptimeRobot · PostHog |

## Repository layout

| Folder | What is in it |
|---|---|
| `apps/web` | The Next.js app: UI, API routes, database schema, scripts |
| `packages/core` | Pure matching and quota logic, with no database or model calls, tested on its own |
| `packages/llm` | The model router: chains, fallback, versioned prompts, tracing |
| `packages/config` | Shared TypeScript and ESLint settings |

Every pull request runs typecheck, lint, tests and a production build, checks
that the schema and the migrations agree, checks the commit messages, scans for
secrets and runs CodeQL.

## Running it locally

Needs Node 22 and pnpm (`corepack enable` gets the pinned version).

```bash
pnpm install
cp apps/web/.env.example apps/web/.env   # every var is documented inline, including free-tier limits
pnpm dev
pnpm typecheck && pnpm lint && pnpm test
pnpm --filter web build && pnpm --filter web test:e2e   # the screens in Chrome, API faked
pnpm --filter web measure:web                           # speed and size of the first screen
```

`apps/web/.env.example` is worth reading on its own — it records the measured free-tier
limit of each provider and which Supabase project settings must be switched on
(neither of which fails loudly when they aren't).

```bash
pnpm --filter @starthunt/db db:migrate    # apply migrations (needs DATABASE_URL_SESSION, the session pooler)
pnpm --filter harvester harvest     # pull companies + jobs from YC/accelerators/ATSes
pnpm --filter web embed-jobs    # backfill job embeddings (idempotent, resumable)
pnpm --filter web probe:providers groq   # verify a model against the REAL schemas
```

`probe:providers` exists because a toy schema proves nothing: a model that passes
a flat 4-field probe can still score 0/3 on this codebase's actual re-rank schema.
Re-run it before adding any model to a chain.

## Honest limitations

- **"Local" roles only really work for one country.** There is no worldwide city
  dataset here, and inventing one would be worse than admitting the limit — so
  it's an extension point with India filled in. Anything unlisted falls back to
  matching the raw location token, which never shows an onsite role on the wrong
  continent but will miss a neighbouring city.
- **Job freshness is not bounded by default.** A 180-day cap changes a broad
  search's mean cosine by 0.0001, but on *narrow* searches it moves 6–14 of the
  top 24 — a real change to what the matcher returns, so it's a knob rather than a
  default. The costs are measured and recorded: 90 days is −0.6% mean cosine, 30
  days is −5.5%.
- **The ranking eval is small.** 4 candidates and 235 grades, drafted by a model
  and checked by one person. It can catch a large change, not a small one.
- **The place and language gates read plain wording.** An office job that never
  says so gets through, and a place not on the list is not recognised.
- **Free-tier capacity is the ceiling on everything.** Groq caps each model by
  tokens, per minute and per day (200,000 a day on `gpt-oss-120b`), and one
  search is a large share of both. A new user's first visit (hello, resume,
  first search) measured 25,547 tokens, so the site can serve a few dozen new
  users a day at most. Cloudflare Workers AI takes over when Groq is full, with a
  smaller daily allowance of its own. Each user now has a daily token budget, so
  one visitor cannot use up the day.
