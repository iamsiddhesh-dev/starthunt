# Cloudflare Workers

**What it is.** Code that runs in small isolates on Cloudflare's network. The free
plan gives 100,000 requests a day, 10 ms of CPU and 50 subrequests a request.

**CPU time is not wall time.** Waiting for a database or a model costs nothing.
Parsing, building prompts and running a database driver do.

**Why we do not serve the API from it.** Measured, the usage panel needs 18 ms and a
search about 180 ms. See `docs/adr/0007-api-stays-on-vercel.md`.

**Where we do use it.** A very small cron Worker starts the daily harvest
(`apps/cron`), which fits easily.

**What tripped us.** A Worker that goes over now and then is allowed to. Under steady
load it is stopped (`exceededCpu`). Measure many requests, not a few.

**Try it.** `apps/spike`, at commit `e65baf2`: `pnpm --filter spike run setup`, then
`pnpm --filter spike measure`.
