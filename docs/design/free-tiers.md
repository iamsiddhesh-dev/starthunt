# Running it on free model tiers

Every model call goes through one package, `packages/llm`. Callers name a task,
never a model. Each task has a chain:

| Task | Chain |
|---|---|
| Chat with tools | Groq `gpt-oss-120b`, Groq `gpt-oss-20b`, Workers AI `gpt-oss-120b` |
| Re-rank | the same three |
| Reading a resume, checking it, writing a draft | Groq `gpt-oss-120b`, Workers AI `gpt-oss-120b` |
| Vectors | Cohere `embed-v4.0`, no fallback |

- **A busy model is left, not waited for.** The call goes to the next one at once.
  Only when all are busy does it wait, for the shortest time a provider asked for.
- **A model that just failed is tried last.** A
  [circuit breaker](../adr/0005-llm-router.md) remembers rate limits, outages and
  refused keys. It only reorders the chain, so it cannot make a call fail that
  would have worked. In a drill with a hanging first model the mean call went from
  11.0 s to 3.0 s (`measure:failover`, assumed timings).
- **Each Groq model has its own limit,** 8,000 tokens a minute, also when both use
  the same key. So the second model adds room without a second account. Groq's
  terms forbid several accounts to get past its limits, and we use one.
- **Batches are sized to fit.** Eight jobs took about 3,600 tokens with the answer,
  so two batches fit in one model's minute. Fifteen at once were refused, and that
  broke search in production once.

## Never paying twice

Answers are cached on the task and the exact prompt, per user: 6 hours for job
scores, 90 days for a resume that was already read. "Delete my data" removes a
person's cached answers too.

## Your own key

You can add your own Groq key. Your turns then run on it alone and are not
counted. It never falls back to the shared one: the people who reach their own
limit are the heaviest users, and that would move their load onto everyone else
without a sign. Keys are stored with AES-256-GCM, tied to the user and provider,
and only the last four characters are ever shown.

## Limits per person

A guest gets 10 messages and 1 search a day, a signed-in user 50 and 10, and both
have a daily token budget. The counts live in Postgres, because each request on
Vercel can be a fresh process and a count in memory would start again at one.
Checking and adding is one SQL statement, so two tabs cannot both take the last
use. A use is given back when the provider fails.

## What it adds up to

A new visitor who says hello, adds a resume and searches used 24,456 tokens.
Groq gives 200,000 a day for each of the two models, so by calculation that is
about 16 such visitors a day, and some more on Cloudflare's smaller allowance.

## What is recorded

Task, provider, model, prompt version, time, tokens and outcome of every attempt
go to [Langfuse](../learn/langfuse.md), failures included. No prompt, reply,
resume or user id is sent. `measure:llm` reads the failover rate and turn times
back.

`probe:providers` tries a model against the real schemas. Run it before adding one
to a chain: a model can pass a small test and still fail on the real thing.
