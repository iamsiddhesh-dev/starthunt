// The unsubscribe link in the email. No sign-in: the signature is the proof.
// GET only asks, because mail scanners open every link. POST turns it off, and
// is also what a mail client's own unsubscribe button sends (RFC 8058).

import { optOut } from "@/lib/digest/settings";
import { digestSecret, validToken } from "@/lib/digest/token";
import { UUID_RX } from "@/lib/user";
import { askPage, badLinkPage, donePage } from "@/lib/digest/unsubscribe-pages";

function signedUser(req: Request): string | null {
  const params = new URL(req.url).searchParams;
  const userId = params.get("u") ?? "";
  const secret = digestSecret();
  return secret && UUID_RX.test(userId) && validToken(userId, params.get("t") ?? "", secret) ? userId : null;
}

export async function GET(req: Request) {
  return signedUser(req) ? askPage() : badLinkPage();
}

export async function POST(req: Request) {
  const userId = signedUser(req);
  if (!userId) return badLinkPage();
  await optOut(userId);
  return donePage();
}
