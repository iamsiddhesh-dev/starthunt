# Runbook: the harvest failed or did not run

The heartbeat monitor (Healthchecks.io) alerts for one of two reasons: a run reported `failed`, or no ping arrived.

## Find out which

```bash
gh run list --workflow harvest.yml --limit 5
```

- **No run today:** the cron Worker did not start it. Cloudflare dashboard → Workers → `starthunt-cron` → Logs. A `GitHub answered 401` or `403` means the token expired: make a new fine-grained token (this repository, Actions: read and write) and run `pnpm --filter cron exec wrangler secret put GITHUB_TOKEN`.
- **A run that failed:** `gh run view <id> --log`. The last lines name the stage or the companies.

## Common causes

| What the log says | Meaning | What to do |
|---|---|---|
| `companies failed: … returned no companies` | A source changed its API | Fix the adapter in `apps/harvester/src/sources/`. Known boards are still harvested. |
| Hundreds of `ENOTFOUND` or timeouts | Network trouble on the runner | Run it again. Nothing is expired in a failed run. |
| Database connection errors | Supabase is down or paused | Check the project dashboard, then run again. |
| The job hit its 120-minute limit | Much slower than usual | Look for one host timing out; lower `HARVEST_CONCURRENCY` if the database refused connections. |

## Run it again

```bash
gh workflow run harvest.yml
```

Running twice is safe: jobs are matched on `(source, external_id)`. From a laptop: `pnpm --filter harvester harvest`, with `--limit 20` or `--stage links` to try one part.

## A closed job's text is gone

That is the cleanup (`prune`), not a failure. If the job is listed again, the next harvest writes the description back and the embedder redoes the vector.

## What a failed run leaves behind

Companies already done are saved. Nothing is expired when more than 25% failed. A row in `harvest_runs` left at `running` is a run that was killed.
