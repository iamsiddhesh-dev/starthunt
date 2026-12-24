// The unsubscribe link in the email. No sign-in: the signature is the proof.
// GET only asks, because mail scanners open every link. POST turns it off, and
// is also what a mail client's own unsubscribe button sends (RFC 8058).

import { optOut } from "@/lib/digest/settings";
import { digestSecret, validToken } from "@/lib/digest/token";
import { UUID_RX } from "@/lib/user";

const page = (body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Daily email · startHunt</title></head><body style="font-family:sans-serif;max-width:420px;margin:64px auto;padding:0 16px;line-height:1.5">${body}</body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );

function signedUser(req: Request): string | null {
  const params = new URL(req.url).searchParams;
  const userId = params.get("u") ?? "";
  const secret = digestSecret();
  return secret && UUID_RX.test(userId) && validToken(userId, params.get("t") ?? "", secret) ? userId : null;
}

const BAD_LINK = "<p>This link is not valid. You can turn the daily email off from the account panel on startHunt.</p>";

export async function GET(req: Request) {
  if (!signedUser(req)) return page(BAD_LINK, 400);
  // A form with no action posts back to this same address, token and all.
  return page('<p>Stop the daily email from startHunt?</p><form method="post"><button type="submit">Stop the emails</button></form>');
}

export async function POST(req: Request) {
  const userId = signedUser(req);
  if (!userId) return page(BAD_LINK, 400);
  await optOut(userId);
  return page("<p>Done. No more daily emails. You can turn them back on from the account panel.</p>");
}
