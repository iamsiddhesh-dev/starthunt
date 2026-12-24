# UptimeRobot

**What it does here.** Calls `/api/health` every 5 minutes and sends an email
when it stops answering 200. It also serves a public status page.

**Why a route of its own.** The database once paused for a month and nothing
told anyone: the home page is a ready-made file and went on answering 200. The
route runs one `select 1` and waits at most 5 seconds, so it fails when the
database does. It creates no visitor, unlike `/api/usage`.

**Why this one.** Better Stack's sign-up asked for a card, and the rule is to
spend nothing with no card on file. UptimeRobot's free plan needs none, checks
every 5 minutes and includes one status page. Its terms allow any use
(read 2026-12-24).

**What it does not tell us.** That the models answer, or that the daily harvest
ran (the harvest has its own heartbeat, see `healthchecks.md`). A problem shorter
than 5 minutes can be missed.

**Setting it up.** A monitor of type HTTP(s), URL
`https://starthunt-live.vercel.app/api/health`, interval 5 minutes, alert by
email. Then a status page with that monitor, and its address in the README.
