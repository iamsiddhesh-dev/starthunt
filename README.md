<p align="center">
  <a href="https://starthunt-live.vercel.app"><img src="docs/screens/first-screen.webp" width="100%" alt="startHunt's first screen: a woodcut tiger in tall grass and the words Let's start hunt."></a>
</p>

# startHunt

**A job-search agent for early-stage startup roles. It reads your resume, searches openings taken straight from companies' own hiring systems, and tells you which are worth applying to, what to lead with and what you are missing.**

[![ci](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/ci.yml/badge.svg)](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/ci.yml)
[![codeql](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/codeql.yml/badge.svg)](https://github.com/iamsiddhesh-dev/starthunt/actions/workflows/codeql.yml)

### [Try it live](https://starthunt-live.vercel.app)

No account needed. Say hello or attach a resume. · [How it works, with pictures](https://starthunt-live.vercel.app/how-it-works) · [Status page](https://stats.uptimerobot.com/uajRohhpVr)

![A resume is attached and read, a request is typed, the search says what it is doing, and six jobs come back with match scores.](docs/screens/search.gif)

A resume goes in, one sentence says what to look for, and six jobs come back. The person and companies are made up, and the waits are cut short: two live searches took 15 and 22 seconds.

## Why it exists

Most of the work in a job search is reading posts for jobs you were never going to get: five years of experience for a junior title, an office in another country, a link that died last week. Job boards leave that reading to you.

startHunt reads them first. It drops what you cannot take, ranks what is left on what you have actually built, and says plainly where you fall short.

## From resume to applied

**1. It learns what you have done.** From a resume, a LinkedIn PDF or your GitHub. You can talk to it before signing in, and signing in later keeps the same chat.

**2. It searches jobs that are really open.** Every day it reads the hiring systems of startups, adds new jobs and removes closed ones: 19,361 open on 24 December 2026.

**3. Every job says why it fits and what is missing.** The score comes with the experience to lead with and the gap to prepare for.

![Six roles with match scores, and one opened with why it fits, what to lead with and what is missing.](docs/screens/job.webp)

**4. It writes the first message, and you send it.** An email and a LinkedIn note for that job, from things you really did.

![A job is opened, a message is asked for, and an email for that job appears, ready to copy.](docs/screens/draft.gif)

**5. It remembers.** Jobs you applied to stay out of later searches, and it tells you when a follow-up is due. It works on a phone too.

<p>
  <img src="apps/web/public/how/phone-results.webp" width="32%" alt="Job results on a phone.">
  <img src="apps/web/public/how/phone-job.webp" width="32%" alt="One job opened on a phone, with why it fits.">
  <img src="apps/web/public/how/phone-later.webp" width="32%" alt="A week later on a phone: a follow-up is due.">
</p>

## The hard parts

Calling a model is the easy bit. These took the engineering, each with a measured result.

| Problem | What I built | Before | After |
|---|---|---|---|
| A server can die in the middle of a reply | [A turn that is saved while it runs](docs/design/system.md#a-turn-is-saved-while-it-runs) | 18 of 20 turns lost | **0** |
| The jobs closest in meaning are often ones you cannot take | [Rules read from each post](docs/design/matching.md), before any model is paid for | 3.3 good jobs in the top 10 | **6.0** |
| A free model can hang, and the person waits with it | [A circuit breaker](docs/design/free-tiers.md) that tries a failing model last | 11.0 s a call | **3.0 s** |
| A job post can tell the model to score it 100 | [Such sentences are removed](docs/design/system.md#text-written-by-strangers) before the model reads the post. Reworded ones mostly get through | 4 of 4 reached it | **0** |
| The server sat in the US and the database in Mumbai | Functions moved next to the data | 1,898 ms for one read | **81 ms** |
| The first screen ran a script on every frame | [Still art moved by CSS](docs/adr/0010-first-screen-without-script-motion.md) | Lighthouse 34 on a phone | **83** |

The first four are tests on made-up people, stand-in models or a drill, so that a crash or a trick could be repeated exactly. [How each was measured](docs/NUMBERS.md), and what was not.

## How it works

```mermaid
flowchart LR
    you([you]) --> web["web app and API<br/>next.js on vercel, mumbai"]
    web <--> pg[("postgres on supabase<br/>jobs and vectors, chats,<br/>limits, saved turns")]
    web --> router["model router"]
    router --> llm["groq, then<br/>cloudflare workers ai"]
    web -->|"your profile's vector"| cohere["cohere"]
    cron["cloudflare cron<br/>once a day"] --> gh["harvester<br/>github actions"]
    boards["greenhouse, lever, ashby,<br/>workable, recruitee"] --> gh
    gh -->|"new and closed jobs"| pg
    gh -->|"daily email, if you ask"| you
```

- **The model decides when to act, and code does the acting.** Searching, saving a profile and recording an application are functions with their own checks.
- **One SQL query does the first ranking,** in the database, so vectors never leave it.
- **Callers name a task, never a model.** One package picks the model, moves on when it is busy and records every try.
- **It all runs on free tiers.**

**Read more:** [how a search picks jobs](docs/design/matching.md) · [where the jobs come from](docs/design/harvester.md) · [living on free model tiers](docs/design/free-tiers.md) · [the rest of the system](docs/design/system.md) · [two failures worth reading](docs/design/failures.md) · [decisions, with what was rejected](docs/adr)

**Built with:** TypeScript, Next.js, React, Tailwind CSS, Postgres, pgvector, Drizzle, Supabase, Vercel AI SDK, GitHub Actions, Playwright, Vitest

## How it is tested

- **Ranking** against 235 graded pairs of person and job, replayed in CI from saved model answers.
- **The server** against a real Postgres engine running inside the tests, built from the same migrations as the live one.
- **The screens** in Chrome, on a wide and a phone size: search, draft, stop, sign in, lost connection. CI also fails when a page gets heavier or slower than its limit.
- **Attacks** written into job posts, resumes and pasted text, 26 of them, judged by code. Not all are stopped, and [the log says which](docs/NUMBERS.md#prompt-injection).

## What it does not do

- **It serves few people.** The free models allow about 16 new visitors a day by calculation, and some more on the backup. You can add your own Groq key.
- **The model's ranking is not proven better than the simple one.** 6.3 good jobs in the top 10 against 6.0, on 4 made-up people, is too close to call. The model stays because it writes the reasons.
- **Jobs near you work for India only.** Elsewhere it matches the name of your place, so it can miss the next town.
- **It does not apply for you.** You send every message yourself.

## Run it yourself

You need Node 22, a free Supabase project, and free keys from Groq and Cohere.

```bash
git clone https://github.com/iamsiddhesh-dev/starthunt && cd starthunt
corepack enable && pnpm install
cp apps/web/.env.example apps/web/.env      # each setting is explained inside
pnpm --filter @starthunt/db db:migrate      # make the tables
pnpm --filter harvester harvest             # fetch jobs, about 40 minutes the first time
pnpm --filter web embed-jobs                # make their vectors
pnpm dev                                    # then open http://localhost:3000
```

| Folder | What is in it |
|---|---|
| `apps/web` | The app: screens, API routes, and the scripts that measure it |
| `apps/harvester`, `apps/cron` | The daily job harvest, and the small Worker that starts it |
| `packages/core` | Matching rules as plain functions, with no database or model |
| `packages/llm`, `packages/db` | The model router and prompts, and the schema and migrations |
| `docs` | Design pages, decisions, runbooks, and every number with its command |

Tests: `pnpm typecheck && pnpm lint && pnpm test`

---

Designed and built by **Siddhesh Kasat** ([GitHub](https://github.com/iamsiddhesh-dev) · [X](https://x.com/__iamsiddhesh__)). [MIT licence](LICENSE).
