# Playwright

**What it does here.** Drives Chrome through the main journeys, on a wide screen
and a phone size: the first screen into the chat, a search, a job, a draft,
marking applied, a limit, a dropped reply, a file too big, the delete lock,
Escape, and reduced motion.

**How the pieces fit.** `playwright.config.ts` starts the production build.
`e2e/fake.ts` replaces `fetch` in the page for `/api/*`, so a reply can be
streamed, cut off or refused on demand. `e2e/journeys.spec.ts` holds the tests.

**Why the API is faked.** CI has no database and calls no model. These tests
check the screens. The server's own rules are tested in `tests/`, against an
in-process Postgres.

**What it does not tell us.** That the real server and the screens still agree:
a change to the shape of an event has to be made in `e2e/fake.ts` too (its types
come from `packages/core`, which catches most of it). No real phone, and no
screen reader.
