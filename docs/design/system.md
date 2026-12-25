# The rest of the system

## Sign-in

Every visitor gets a session at once and can use the product before signing in.
Signing in with Google upgrades that same account. If the Google account already
exists, the guest's chats, applications and searches are moved into it in one
transaction.

## A turn is saved while it runs

Words appear as they are written, and a search says what it is doing. Cards are
stored before they are sent, and the words about once a second. With the server
killed in the middle of 20 turns, 18 were lost before and none after
([decision record 8](../adr/0008-streamed-replies.md), `measure:crash`). A reply
can be stopped, which also stops the search behind it.

## Long chats

Each turn sends the model the recent messages and a summary of the older ones.
The chat stores how many messages the summary covers. If that count is wrong
nothing fails, the agent just forgets things, so messages are never deleted from
the middle and their order is a number, not a time that can tie.

## Text written by strangers

Job posts, resumes and pasted text go into prompts, and some posts carry orders
for a model. Sentences that tell a model what to score are removed, tools accept a
name or link only from a short message the person typed, and links nobody gave us
are taken out of replies ([decision record 6](../adr/0006-untrusted-text.md)).
This stops copied tricks. Reworded ones mostly get through: 1 of 8 was caught.

## Database changes

The schema is a baseline taken from production plus numbered migrations. A script
builds an empty Postgres from them and compares it with the live one, down to
columns and indexes. CI fails when the schema changes without a migration, and a
test fails if any table has row level security off, since the browser's public key
could then read it
([decision record 1](../adr/0001-schema-migrations-with-drizzle-kit.md)).

## The daily email

Off until you turn it on. It holds new jobs for your last search and follow-ups
that are due, with one-click unsubscribe
([decision record 9](../adr/0009-daily-email-over-gmail.md)).

## The first screen

It ran a script on every frame. It is now still art moved by CSS, and CI holds it
to limits for size, paint time and idle work
([decision record 10](../adr/0010-first-screen-without-script-motion.md)).

## Watching it

`/api/health` fails when the database does, and
[a monitor](../learn/uptimerobot.md) calls it every 5 minutes. Ten named events
are counted, with no cookie, no recording and no text
([what is sent](../learn/posthog.md)).
