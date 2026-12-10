# Numbers

Every number claimed about this project, with the command that reproduces it.

Rows dated before 2026-12-11 were measured when the app was at the repository root. Since the move to `apps/web`, an `npm run <script>` below is `pnpm --filter web <script>`, and `scripts/` means `apps/web/scripts/`.

## Latency of the read endpoints

`npm run measure:latency`: 50 sequential requests per path from a client in India, one anonymous account, time to the last byte. The database is in Mumbai.

| Date | Commit | Function region | Path | p50 ms | p95 ms |
|---|---|---|---|---|---|
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/` (static, control) | 40 | 54 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/usage` | 1898 | 2117 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/account` | 1073 | 1260 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/applications` | 1463 | 1508 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/conversations` | 1056 | 1183 |
| 2026-12-10 | `24e1d42` | `iad1` (US) | `/api/keys` | 1422 | 1456 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/` (static, control) | 49 | 276 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/usage` | 81 | 756 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/account` | 66 | 91 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/applications` | 65 | 91 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/conversations` | 60 | 206 |
| 2026-12-10 | `3715e60` | `bom1` (Mumbai) | `/api/keys` | 71 | 367 |

## Tokens per new user

`npm run dev:measure`, then `npm run measure:tokens -- --live`: one new anonymous user says "hi", uploads the made-up resume in `scripts/fixtures/synthetic-resume.txt`, answers the narration turn, and asks for a search. The account is deleted at the end. Every number is the usage the provider returned for that call. Run on a separate free Groq test account, so the live site's allowance was not touched. `npm run measure:tokens` (no flag) counts the prompts offline with the gpt-oss tokenizer, for free.

| Date | Commit | Stage | Calls | Input | Output | Total |
|---|---|---|---|---|---|---|
| 2026-12-10 | `a9c15cd` (before) | "hi" | 2 | 5,329 | 71 | 5,400 |
| 2026-12-10 | `a9c15cd` (before) | resume upload | 2 | 3,572 | 2,986 | 6,558 |
| 2026-12-10 | `a9c15cd` (before) | narration turn | 2 | 5,473 | 188 | 5,661 |
| 2026-12-10 | `a9c15cd` (before) | search turn | 4 | 10,886 | 2,138 | 13,024 |
| 2026-12-10 | `a9c15cd` (before) | **whole journey** | **10** | 25,260 | 5,383 | **30,643** |
| 2026-12-10 | `1291d70` (after) | "hi" | 1 | 2,705 | 54 | 2,759 |
| 2026-12-10 | `1291d70` (after) | resume upload | 2 | 2,819 | 2,773 | 5,592 |
| 2026-12-10 | `1291d70` (after) | narration turn | 1 | 2,860 | 146 | 3,006 |
| 2026-12-10 | `1291d70` (after) | search turn | 4 | 11,476 | 2,714 | 14,190 |
| 2026-12-10 | `1291d70` (after) | **whole journey** | **8** | 19,860 | 5,687 | **25,547** |

- One run per side, so treat stage numbers as rough. The two search turns differ in shape: before was 1 chat step, 2 re-rank batches and a closing reply (1 job shown); after was 1 chat step and 3 re-rank batches with no closing reply (4 jobs shown). The narration answers differed, so the searches did too.
- In the after run Groq's 8,000 tokens-a-minute limit filled during the upload and the search, and Workers AI served the hardening call and one re-rank batch (6,230 tokens). Groq itself carried 19,317.
- Cached input was 0 on every call, on both runs. See "Prompt caching" below.

### Re-rank prompt: tokens and match quality

`npm run compare:rerank -- --run <label>` scores 24 frozen public jobs (`scripts/fixtures/rerank-shortlist.json`) for the made-up candidate, in 3 batches of 8, one batch at a time, all on Groq `gpt-oss-120b` at low reasoning effort. `--compare <a> <b> --noise old old2` compares runs.

| Date | Run | Commit | Input per batch (mean) | Output per batch (mean) |
|---|---|---|---|---|
| 2026-12-10 | old, old2 (6 batches) | `a9c15cd` | 2,553 | 1,436 |
| 2026-12-10 | new (3 batches) | `1291d70` | 2,604 | 995 |

| Pair | Mean score difference | Same side of 60 | Top 10 shared |
|---|---|---|---|
| old vs old2 (same prompt twice: the noise) | 9.7 | 21/24 | 6/10 |
| old vs new | 7.7 | 22/24 | 7/10 |
| old2 vs new | 7.8 | 21/24 | 8/10 |

The new prompt moved scores less than running the old prompt twice does, on all three checks, and wrote 31% fewer output tokens per batch.

### Providers

| Date | Commit | Check | Result | How to check |
|---|---|---|---|---|
| 2026-12-10 | `49843fa` | Workers AI `@cf/openai/gpt-oss-120b`, production prompts and settings | resume 3/3, re-rank 3/3, tool calls 3/3 | `npm run probe:providers -- workersai` |
| 2026-12-10 | `49843fa` | Groq requests a day, per model, on a free account | 1,000 for `gpt-oss-120b`, 1,000 for `gpt-oss-20b` | `npm run probe:providers -- --limits` |

### Prompt caching

| Date | Check | Result | How to check |
|---|---|---|---|
| 2026-12-10 | Groq cached input tokens on a free account, gpt-oss models | 0 on all 18 calls of both journeys (same system prompt sent repeatedly) | `cached` column of `npm run measure:tokens -- --live` |

## Security

| Date | Commit | Metric | Value | How to check |
|---|---|---|---|---|
| 2026-12-10 | `3715e60` | Known security issues open | 4 before, 0 after | `npm test` covers the owner check, per-user cache and quota refunds; the unused route is gone from `next build` output |

## Monorepo and CI (phase 1)

| Date | Commit | Metric | Value | How to check |
|---|---|---|---|---|
| 2026-12-11 | `3b9a001` | Tests | 69 (28 in `packages/core`, 41 in `apps/web`); 43 before | `pnpm test` |
| 2026-12-11 | `3b9a001` | `packages/core` line coverage | 100% (79/79) | `pnpm --filter @starthunt/core test` |
| 2026-12-11 | `ea4c27a` | CI time of a pull request | `ci` 1.9 runner minutes (checks 73 s, commitlint 28 s, gitleaks 15 s), `codeql` 1.1 | `node scripts/measure-ci.mjs 48632276397` (and `48632275937`) |
| 2026-12-11 | `3b9a001` | CI time of a push to main | `ci` 1.4 runner minutes | `node scripts/measure-ci.mjs 48633401315` |
| 2026-12-11 | `4d6b3cb` | First-load JavaScript of `/`, gzipped | 272.7 KB without Sentry, 332.0 KB with the standard import, 273.0 KB loaded after the page | `pnpm --filter web build && pnpm --filter web measure:bundle` |
