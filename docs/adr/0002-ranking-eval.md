# 0002: measure ranking against a small hand-checked set

Date: 2026-12-11. Status: accepted.

## Context

Nothing measured whether a search returns good jobs. The only check compared two prompt versions with each other, so it could say that results had changed and not whether they had got better. It also showed that the re-rank is noisy: the same prompt run twice moves a job's score by about 10 points.

## Decision

A golden set in `apps/web/eval/golden/`, and a script that runs the code a search runs over it.

- **4 made-up candidates**, each with a frozen pool of 24 real, public postings: the 12 closest by vector similarity, 6 close ones the candidate could plausibly take, 4 from ranks 13 to 150 and 2 from ranks 151 to 600. The last two groups are there so the eval can see jobs the vector stage ranks low.
- **96 grades from 0 to 3** (`eval/LABELING.md`). Grade 2 or 3 counts as relevant.
- **precision@10, nDCG@10 and recall@10** (`packages/core/src/eval.ts`). precision@10 always divides by 10, so a short list of good results cannot score full marks.
- **The same code path as production.** `rerankAndSelect` in core is what a search calls; the eval passes it a different model call.
- **A pinned model.** Live runs use one model, no cache and no fallback, so a busy minute cannot change which model is measured.
- **Saved runs.** Every batch's answer is committed, so the metrics can be recomputed offline, and CI does so.

## Why not Promptfoo

The thing being measured is not one prompt. It is SQL filters, then gates in code, then batched model calls, then a threshold. A script that calls those functions measures them as they are, adds no dependency, and its replay runs in the existing Vitest job.

## Limits

- Small: 4 candidates. One of them can move the mean precision@10 by up to 0.25.
- The pools were built with the vector ranker, which favours it. The low-ranked samples soften this and do not remove it. This matters when comparing embedding models.
- The grades were drafted by a model and reviewed by one person, who changed none of them. They are not two independent judgments.
- The language, office and region gates were written while looking at these grades, so their score here is likely higher than on new jobs.
- A pool holds 24 jobs. In production, a job that a gate drops is replaced by the next eligible one; in the eval nothing replaces it.
