# Streaming a reply

**What it does here.** Words appear as the model writes them, a search says what
it is doing, and the turn is saved as it goes.

**How the pieces fit.** `streamText` gets parts from the provider as
server-sent events. `packages/llm/src/stream.ts` waits for the first word or
tool call (so another model can still take over), then watches for a break or a
silence. `lib/chat/agent.ts` passes whole words on as events. The route writes
each event as one line of JSON, and `components/chat/thread.ts` turns those
lines into what is on screen.

**Why lines of JSON, and not the AI SDK's UI stream.** The thread lives on the
server here. The events carry job cards and search steps that are ours.

**Things that would have gone wrong.**

- Token counts come with the last part of a stream. Workers AI sends none unless
  asked (`includeUsage`), so a streamed reply would have cost nothing on paper.
- A stream that starts well counts as a success too early. The circuit breaker
  is now told how it ended, or a model that keeps breaking half way would never
  be moved to the back.
- A link must not be shown a piece at a time: only whole words are released.
- A function goes on after the tab closes only if it is told to (`after()`).

**The limits.** Vercel's free plan stops a function at 60 s, so the whole turn
has 45.
