# Embeddings on Workers AI (tried, not used)

**What we tried.** Making the job and profile vectors with bge-m3 on Cloudflare Workers AI in place of Cohere. It is free up to 10,000 neurons (Cloudflare's unit of work) a day, on an account the chat already uses as a fallback.

**How we tried it without risk.** The new vectors went into a second column, so search kept reading the old one. A background job filled it over three days.

**What we measured.** About 19,000 jobs cost 0.66 to 0.71 neurons each. One profile costs 0.23. On 235 graded pairs the full search scored precision@10 0.475 with bge-m3 and 0.675 with Cohere, so search stayed on Cohere (`docs/adr/0004-keep-cohere-embeddings.md`).

**Why the column is gone.** Nothing read it, and keeping it meant storing a second vector for every job and spending neurons the chat fallback also needs. The client, the job and the column were removed. The code is in git history at commit `bf7553d`.

**Gotchas, if this is tried again.**

- Vectors from two models cannot be compared. Switching means re-embedding every job and every profile.
- A request is refused with 413 when its texts add up to more than 60,000 estimated tokens. Halve the batch and go on.
- A text cut in the middle of an emoji makes the whole batch invalid JSON.
- A better score on vector order alone did not mean better results after the filters and the re-rank. Judge the whole pipeline.
