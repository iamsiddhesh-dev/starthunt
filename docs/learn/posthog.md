# PostHog, and what is counted

**What it does here.** Shows how far people get: home page, chat, resume,
search, job, apply.

**What is sent.** An event's name, whether the screen is a phone's, and for a
search how many jobs it showed. The list of names is the type in
`apps/web/lib/events.ts`. Never chat text, a file name, a job title or an
account.

**What is not used.** No SDK, no cookie, no local storage, no session recording,
no person profiles. A browser that sends Do Not Track or Global Privacy Control
is not counted.

**Why no SDK.** Ten event names need one `fetch`. The SDK adds script to every
visit and records more than we want: chats and resumes are on the screen.

**Reading it.** The id lasts until a reload, so a funnel is per visit, not per
person, and someone who comes back tomorrow counts as new.

**Setting it up.** A free PostHog project (no card). Turn on "Discard client IP
data" in the project's settings. Put its project API key in Vercel as
`NEXT_PUBLIC_POSTHOG_KEY` (and `NEXT_PUBLIC_POSTHOG_HOST` for the EU cloud),
then redeploy: the key is read when the site is built.
