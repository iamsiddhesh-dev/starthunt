# 4. Search stays on Cohere embeddings for now

Date: 2026-12-22

## Context

Embeddings come from Cohere on a trial key (1,000 calls a month). We planned to
move to bge-m3 on Workers AI, which is free up to 10,000 neurons a day on an
account we already use. Both give 1,024 numbers. bge-m3 vectors were written into
a second column (`embedding_bge`) so that search did not change while we tested.

The rule was fixed before any result: switch only if bge-m3's mean precision@10
for the full pipeline is not below Cohere's.

## Result

On 235 graded pairs (`apps/web/eval/`), two live runs per model:

| | precision@10 | nDCG@10 |
|---|---|---|
| Cohere embed-v4.0 | 0.675 | 0.685 |
| bge-m3 | 0.475 | 0.468 |

## Decision

Do not switch. Search keeps reading `jobs.embedding`.

## What this leaves open

- Cohere is still the only embedding service. A profile save no longer fails
  when it is down: the profile is stored without a vector and the next search
  makes it (`apps/web/lib/profile/save.ts`). Search itself still needs Cohere
  once for a new or changed profile.
- The bge-m3 column, its client and its embedding pass were removed on
  2026-12-22, with the vectors. A next attempt starts with a new backfill (the
  first took three days). The removed code is at commit `bf7553d`, and the
  scores behind the table above stay in `apps/web/eval/`.

## Limits of this test

- 4 made-up candidates. One of them can move the mean by a lot.
- 139 of the grades were drafted by a model from a shortened view of each
  posting and accepted without changes.
- 96 of the pooled jobs were first picked by Cohere's ranking. Both models' own
  top 24 were added to make up for it.
- One setup of bge-m3 was tested: the same text Cohere gets, with no instruction
  or other tuning.
