# 0003: harvest daily in GitHub Actions, started by a Cloudflare cron

Date: 2026-12-11. Status: accepted.

## Context

The job list was refreshed by hand. The script had been run twice, and the second run stopped partway: an error handler wrote to the database during a network failure, threw, and took the whole run with it. It also re-scanned every company's careers page each time, although it saved the answer.

## Decision

- **The work runs in GitHub Actions** (`.github/workflows/harvest.yml`). It is free for public repositories, has no CPU or request cap that matters here, and keeps logs.
- **A Cloudflare cron Worker starts it** (`apps/cron`), by calling `workflow_dispatch`. GitHub switches off `schedule:` triggers after 60 days without a commit, and this project is expected to sit untouched for longer than that.
- **A heartbeat monitor expects one ping a day** and alerts when it is missing or when `<url>/fail` is called. The first choice was Better Stack; its sign-up asked for a card, and the project runs on free tiers with no card, so it is Healthchecks.io. The harvester only needs a URL, so the provider can change without a code change.
- **One company cannot stop a run.** Each is isolated with a 90 s limit; database writes retry on connection errors; a run is `failed` only if a whole stage threw or more than 25% of companies failed.
- **Gates and link status are worked out here**, once, so a search reads columns instead of parsing descriptions and calling job boards.

## Alternatives

| Option | Why not |
|---|---|
| Vercel Cron | A run takes many minutes; a Hobby function stops after 60 s. |
| GitHub `schedule:` | Disabled after 60 quiet days, silently. |
| Harvest inside a Worker | Free Workers allow 10 ms of CPU and 50 subrequests an invocation. |
| A queue per company | Right for tens of thousands of companies. About two thousand fit in one process with a concurrency limit. |

## Consequences

- Two secrets to keep alive: the Worker's GitHub token (it expires) and the heartbeat URL. An expired token shows as a missed heartbeat.
- `embed-jobs.yml` keeps its own 6-hour schedule, so embedding and housekeeping do not depend on the new chain.
- **Closed jobs are emptied, not deleted.** 14 days after a job was last listed, its description and vector are set to NULL unless a match or application points to it. The database is capped at 500 MB, and one catch-up run left about 91 MB in closed rows. The space is reused; the file does not shrink without `db:reclaim`.
- Closing a job relies on its board answering. A board that fails for a week has its jobs expired; one that answers with an empty list closes them at once.
