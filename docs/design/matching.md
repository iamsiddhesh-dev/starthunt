# How a search picks jobs

Four stages. Most of the work happens in the ones that cost no model tokens,
which is what makes the whole thing fit on free tiers.

```mermaid
flowchart TD
    p["profile: resume, GitHub, LinkedIn text"] --> q["1. one SQL query<br/>filters, then vector order"]
    q -->|"at least 150 jobs"| g["2. rules in code<br/>language, office place, region"]
    g -->|"closest 24"| r["3. model re-rank<br/>batches of 8, two at a time"]
    r -->|"every job scoring 50 or more"| l["4. apply link check"]
    l --> c["job cards"]
```

1. **One SQL query.** Role words, work place, team size, senior titles, years
   asked for and student-only posts are filters. What is left is ordered by how
   close its vector is to the profile's.
2. **Rules in code.** The language a post asks for, office days in another place
   and region limits are read from the text of the post.
3. **Re-rank.** A model reads the closest 24 posts against the profile and
   returns a score, the reason, what to lead with and what is missing. Jobs are
   dealt across the batches in turn, so no batch holds only weak ones.
4. **Link check.** A link the harvester saw working in the last day is trusted.
   Any other is asked, and a dead one is dropped.

**There is no fixed number of results.** Every job that scores 50 or more comes
back. If three fit, you get three. The bar was 70, or 60 when few passed, until
the eval showed that it hid 8 and 13 of 28 good jobs in two runs.

## Does it rank well?

Measured on 235 grades: 4 made-up candidates and real posts (`apps/web/eval/`).
A model drafted the grades under written rules and one person accepted them
unchanged. precision@10 is how many of 10 places hold a job worth applying to.
nDCG@10 also rewards putting the better job higher.

| Setup, under today's rules | precision@10 | nDCG@10 |
|---|---|---|
| Vector order alone | 0.325 | 0.441 |
| Vector order after all the rules, no model | 0.600 | 0.693 |
| **What ships:** the same, then the re-rank (one run) | 0.625 | 0.661 |

- **The rules did most of the work,** and they cost no tokens.
- **The re-rank has not clearly beaten vector order.** One job in 40 is 0.025,
  and a job's score moves by 8 to 10 points between two runs of the same setup.
  It stays because it also writes the reason, the gaps and what to lead with, and
  its score hides weak matches.
- **A cheaper embedding model lost** (0.475 against 0.675, both under the rules of
  that time), so search [stayed on Cohere](../adr/0004-keep-cohere-embeddings.md).
- The rules were written while looking at the first 96 grades, so expect them to
  do worse on new jobs.

```bash
pnpm --filter web eval:ranking -- --vector        # offline, free
pnpm --filter web eval:ranking -- --replay rules  # offline, from saved model answers
pnpm --filter web eval:ranking -- --run mylabel --layout interleaved  # live, about 45k tokens
```

Why the set is built this way: [decision record 2](../adr/0002-ranking-eval.md).

## Why the first stage is one query

It used to be two: a filter that pulled up to 1,500 whole job rows out of
Postgres, text and vector included, and a loop in JavaScript that ranked them.
The free plan allows 5 GB out of the database a month, and most of that was
vectors nobody would see.

Ranking inside the database sends no vectors out. One search now brings back 0.7
to 1.3 MB, where whole rows would weigh 2.3 to 25.9 MB (4 profiles,
`measure:search`).

It also fixed a quieter bug. The old query kept the 1,500 newest matching rows
and ranked only those, so on a broad search an older job that fitted better could
not be found.

## The index that is not there

An `hnsw` vector index is the usual next move. It is left out on purpose:

- **It would not cut what leaves the database.** That came from not sending 1,500
  rows, not from how Postgres finds the top 150.
- **The exact order is fast enough.** The query takes 0.24 to 0.37 s, trip from a
  laptop included, in a search turn that took 15 and 22 s in two live tries.
- **It costs recall.** An approximate index can miss a job the exact order finds.
- **It takes space** in a 500 MB database that is already at 385 MB.

If the job list grows until that query takes a second, it is worth another look,
with the exact order as the baseline to match.
