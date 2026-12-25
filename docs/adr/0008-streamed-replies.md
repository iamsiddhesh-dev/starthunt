# 8. Replies are streamed over our own events, and a turn is saved while it runs

Date: 2026-12-22

## Context

A chat reply arrived all at once: half of turns showed nothing for 3.2 s or more,
and a search up to 32 s (`measure:chat`, 10 turns before this change). What a
turn produced was saved only when it ended, so a function that died lost it.

## Decision

1. **`streamText` on the server, our own events to the browser.** One JSON object
   a line, typed as `ChatEvent` in `packages/core/src/chat-events.ts`: a search
   step, words, cards, the checked reply. Not the AI SDK's `useChat`: the server
   owns the thread and `useChat` expects to own it in the browser. The final
   `text` event is unchanged, so a tab still running the old page keeps working.
2. **A model can be swapped only until it shows something.** The chain tries the
   next one on a failure before the first word or tool call. After that, another
   model would add a second half reply to the first, so the words are kept and
   marked as cut off, with a "try again" button.
3. **Only whole words are released**, after the same checks as a finished reply.
   A link or a key has no space in it, so half of one is never shown.
4. **A turn is stored as it happens** (`lib/chat/turns.ts`): cards are written
   before they are sent, the words so far about once a second in a `chat_turns`
   row, and the final reply and the row's removal in one transaction. A row
   older than 75 s is a dead turn, because Vercel stops a function at 60 s.

## Why not one of these instead

- **Half-written rows in `messages`:** rows there are never deleted or edited
  away, because the rolling summary counts them.
- **A queue or a resumable stream store (Redis):** another service, to keep a
  60-second turn alive. The database already holds the thread.
- **Save only at the end, but on `after()`:** still nothing to show a reload.

## Limits

- Words written since the last save are lost in a crash, up to about a second.
- A reload follows the turn by asking every 1.5 s. It does not resume the stream.
- A closed tab does not stop the turn, so its tokens are spent. Since 2026-12-25
  there is a stop button: it asks `POST /api/chat/stop`, and the turn, a search
  included, ends and keeps what it had shown.
