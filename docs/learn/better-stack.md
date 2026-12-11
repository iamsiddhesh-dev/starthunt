# Better Stack

**What it does here.** A heartbeat: the harvest calls a URL when it ends. If no call arrives in a day (plus 2 hours' grace), or the run calls `<url>/fail`, it sends an email.

**Why a heartbeat and not an uptime check.** An uptime check asks "is the server answering?". A scheduled job has no server. The failure to catch is silence, and only something that expects a call can notice that none came. The old harvest stopped for months without anyone knowing.

**Why not the alternative.** Healthchecks.io does the same job. Better Stack also does uptime checks and a public status page, which the project will use later, so one account covers both.

**What we measured.** Nothing yet: it has not seen a week of runs.
