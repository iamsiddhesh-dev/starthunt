# 5. A circuit breaker in memory that reorders, never removes

Date: 2026-12-22

## Context

Each task has a chain of models. A busy one is left at once for the next, but
the next call started with it again. One new visitor on the live site made 6
re-rank tries on Groq and 5 were refused (`measure:llm`, 2026-12-22). Two other
faults had no defence: an unreachable provider stopped the chain, and a hanging
one could use up the whole 45 s turn.

## Decision

`packages/llm/src/breaker.ts` remembers failures per key and model. A distrusted
entry goes to the back of the chain.

| Failure | Distrusted for |
|---|---|
| 429 with a wait time | that long, at most 1 hour |
| 5xx, unreachable, attempt time limit, 429 without a time | after 3 in a row: 30 s, doubling to 5 minutes |
| 402, 404 | 1 hour |
| 401, 403 | 10 minutes, every model on that key |
| Our own bad request, or a reply that does not fit the schema | never |

After a cool-off one call is the test; others keep the entry at the back until
it reports. A rate limit needs no test, since the provider said when it ends:
with one, the second of two parallel calls went to the slower backup.

Each attempt also has a time limit, and a network failure now moves to the next
model. The limit is tight for Groq (10 to 20 s by task) and loose for Workers AI
(25 to 45 s), which is last in every chain and several times slower. A first
try at 20 s for Workers AI cut off a re-rank batch that was still working, and
the search lost a third of its jobs.

## Why reorder and not remove

A breaker that removes entries can turn "the backup is slow" into "nothing
answered". Moved to the back, a distrusted model is still tried when everything
else has failed, so the breaker cannot make a call fail that would have worked.

## Why in memory

A shared table would add a database query before every model call. A new server
instance relearns from one failed call. Workers (the planned API) restart more
often, so this is to be looked at again then.

## What the drill shows

`pnpm --filter web measure:failover`: 20 calls, one every 5 s, on a pretend
clock with assumed durations.

| Fault | Wasted tries, off → on | Mean time, off → on |
|---|---|---|
| First model rate limited | 20 → 1 | 1.06 → 1.00 s |
| First model answering 503 | 20 → 4 | 1.50 → 1.10 s |
| First model hanging | 20 → 4 | 11.00 → 3.00 s |
| Groq unreachable | 40 → 8 | 1.40 → 1.08 s |
| Groq refusing the key | 20 → 1 | 1.10 → 1.00 s |

It does not reduce how often a backup model answers. `measure:llm` counts that
separately.

## Limits

- The time limits rest on a handful of live calls. Check them against traffic.
- The first calls of an outage still pay for it.
