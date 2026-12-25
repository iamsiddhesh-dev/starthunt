# Where the jobs come from

`apps/harvester` reads startup company lists, finds which hiring system each
company uses, and pulls the openings from that system. So a job on a card is one
the company itself lists.

| Company lists | Hiring systems | Also |
|---|---|---|
| Y Combinator, accelerators | Greenhouse, Lever, Ashby, Workable, Recruitee | Himalayas, a feed of remote jobs |

A Cloudflare cron Worker starts it once a day in GitHub Actions
([why not GitHub's own schedule](../adr/0003-harvest-in-github-actions-via-cloudflare-cron.md)).
A [heartbeat monitor](../learn/healthchecks.md) sends an email when a run fails
or does not happen.

- **Rate limits are waited out,** and never read as "this company has no jobs".
- **One company cannot stop a run.** Each has its own time limit and error
  boundary. The script before this one stopped partway for exactly that reason.
- **The hiring system is remembered,** so most runs ask once per company.
- **Facts are worked out once:** years asked for and student-only are columns, and
  a search filters on them in SQL.
- **Closed jobs leave:** gone from the board, a dead apply link, or not seen for a
  week.
- **One opening, one card:** the feed's copy of a job that is on a company's own
  board is hidden.
- **The free database stays small.** Two weeks after a job closes its text and
  vector are erased, unless a saved match or application points to it.

New jobs get their vectors right after the harvest, so a search waits for nothing.
A second workflow runs every 6 hours: it finishes any vectors left over, clears
old rows and keeps the free database from pausing.

**Measured** over the first 9 runs the cron started: all finished, median 9.0
minutes, 0 to 4 of about 868 companies failing in a run, 675 new jobs a day.
On 2026-12-24 there were 19,361 open jobs. Commands and dates are in
[NUMBERS.md](../NUMBERS.md#harvester).
