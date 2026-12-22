# Langfuse

**What it does here.** It holds one record per request that used a model: the chat turn, the resume upload or the outreach draft, with every attempt under it. `packages/llm/src/langfuse.ts` writes them. `pnpm --filter web measure:llm` reads them back.

**Why it, and not the Vercel logs.** The free plan keeps logs for about 30 minutes. Langfuse keeps 30 days, which is enough to get a failover rate and a p95.

**What is sent.** Task, provider, model, prompt version, start and end times, token counts and outcome. No prompt, reply, resume, name or user id. Sentry is set up the same way. The price: a bad conversation cannot be read back.

**Why the records are made by hand.** Langfuse's plugin for the AI SDK records the prompt and the reply by default. Building the record from our own event means there is no text in it to leak.

**Two things that would have gone wrong.** Sentry also uses OpenTelemetry, and keeps one request in 20. A second tracer copies that decision, so 19 in 20 records would have been dropped. It also hangs our spans under Sentry's, which Langfuse never sees. `tests/langfuse.test.ts` fails without the fix.

**The limits.** Free plan: 50,000 units a month, no card, 30 days of history. A unit is a record or an attempt.
