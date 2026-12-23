# Runbook: the daily email

`digest` job in `.github/workflows/harvest.yml`, after the new jobs are embedded.
It sends nothing until the three settings below exist.

## Set it up

1. Apply migration `0007` (`database-migration.md`) before deploying the code.
2. Make a Gmail account for the site. Turn on 2-step verification, then create an
   app password at myaccount.google.com/apppasswords.
3. Make a long random string for `DIGEST_SECRET`.
4. GitHub repository secrets: `DIGEST_SECRET`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`,
   `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and
   optionally `DIGEST_HEARTBEAT_URL`. `DATABASE_URL` is already there.
5. Vercel: `DIGEST_SECRET`, the same value, then redeploy. Without it the toggle
   is hidden.

## Try it

- `pnpm --filter web digest -- --dry-run` writes the emails to a temporary folder
  and records nothing. It does use model tokens.
- `pnpm --filter web digest -- --only <address>` sends to one opted-in account.

## When it fails

The last line of the job says `N sent, N skipped, N failed`.

| Sign | Likely cause | What to do |
|---|---|---|
| "digest not configured" | A secret is missing | Step 4 |
| Every send fails with `Invalid login` | App password revoked, or 2-step turned off | New app password |
| `All 1 rerank batch(es) failed` | Model limits used up | Nothing: they are retried the next day |
| Someone gets no email | Nothing new for their last search and no follow-up due | Expected |

To stop all email: delete the `GMAIL_APP_PASSWORD` secret.
