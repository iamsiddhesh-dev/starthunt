# Cloudflare Cron Triggers

**What it does here.** `apps/cron` is a Worker with no HTTP route. Cloudflare calls its `scheduled` handler once a day, and it asks GitHub to run the harvest workflow.

**Why not GitHub's own `schedule:`.** GitHub disables scheduled workflows in a public repository after 60 days without a commit.

**Why not do the work in the Worker.** The free plan gives 10 ms of CPU and 50 subrequests an invocation. Starting a workflow is one subrequest.

**The cost.** One more thing with a secret. The GitHub token expires, and when it does the Worker calls the heartbeat's `/fail` URL if it has one.

**What we measured.** The Worker is 1.01 KiB (0.62 KiB gzipped), from `wrangler deploy --dry-run`.
