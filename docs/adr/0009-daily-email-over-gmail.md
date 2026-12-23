# 0009: the daily email is sent over Gmail SMTP

2026-12-23.

## Context

Signed-in users can turn on a daily email with new matches and due follow-ups.
The site has no domain of its own, and the rule is to spend nothing.

## Choice

A Gmail account that only sends this mail, over SMTP with an app password, from
the daily GitHub Actions run.

- **Resend:** without a verified domain it sends only to the account's own
  address, and `vercel.app` cannot be verified as we do not control its DNS.
- **Buying a domain:** costs money every year.

## Consequences

- The sender is a Gmail address. Gmail limits how many messages an account sends
  a day, which a few hundred users would reach.
- The limit that bites first is the model: at most 15 searches a run, from the
  same Groq tokens as the site. Others are picked up the next day.
- Every email carries an unsubscribe link signed with `DIGEST_SECRET`, and the
  one-click unsubscribe header (RFC 8058).
- No open tracking: it needs a pixel, and there is nowhere yet to count it.
- If the site gets a domain, only `scripts/digest.ts` changes.
