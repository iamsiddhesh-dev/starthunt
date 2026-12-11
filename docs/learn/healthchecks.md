# Healthchecks.io

**What it does here.** A heartbeat: the harvest calls a URL when it ends. If no call arrives in a day (plus 2 hours' grace), or the run calls `<url>/fail`, it sends an email.

**Why a heartbeat and not an uptime check.** An uptime check asks "is the server answering?". A scheduled job has no server. The failure to catch is silence, and only something that expects a call can notice that none came. The old harvest stopped for months without anyone knowing.

**Why this one.** Better Stack was the first choice, but its sign-up asked for a card. The project runs on free tiers only, with no card on file anywhere. Healthchecks.io has a free plan that, as far as we know, needs only an email address. The harvester reads one setting, `HEARTBEAT_URL`, so switching provider later is a change of secret, not of code.

**What we measured.** A deliberate failed run turned the check red and sent an email within about a minute. It has not yet seen a week of runs.
