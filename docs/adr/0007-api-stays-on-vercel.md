# 7. The chat and usage APIs stay on Vercel

Date: 2026-12-22

## Context

The plan was to move the API to a Cloudflare Worker on the free plan: 10 ms of
CPU and 50 subrequests a request. Before rewriting anything we ran the real
chat and usage handlers in a throwaway Worker (`apps/spike`, at commit `e65baf2`) and measured them.
The bar was CPU p99 under 10 ms and fewer than 50 subrequests.

## Decision

Keep them on Vercel in Mumbai (`bom1`).

| Request | CPU ms p50 / p99 | Result |
|---|---|---|
| `/api/usage` | 18 / 48 | fails |
| chat "hi" | 20 / 60 | fails |
| chat search | 179 / 440 (only the 35 of 100 that finished) | fails, 59 stopped by Cloudflare |

Subrequests passed: 8 to 9 for a search, and database queries do not count. All
numbers are in `docs/NUMBERS.md`.

## What we learned

- The database driver alone is close to the limit. A request with one query used
  5 ms at p50, and 30 queries used 19 ms. These runs have no model and no stand-in
  in them.
- Going over does not fail at once. The first trial searches passed at about 220 ms;
  under steady load most were killed. A short test would have said yes.

## Why not one of these instead

- **Workers Paid ($5 a month):** allows 30 s of CPU. The project is free tiers only.
- **Fewer queries:** `/api/usage` would have to lose half its CPU and a search more
  than nine tenths of it.
- **Move only the small read routes:** some would fit, but the API would be split
  across two hosts, and Vercel in Mumbai already answers reads in 60 to 80 ms at p50.

## What it costs us

No single origin on Cloudflare, and Vercel Hobby's 60 s function limit stays. The
plan to rebuild the API as a Worker and switch traffic to it is dropped.
