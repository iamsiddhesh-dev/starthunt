// The unsubscribe link has to work from an inbox, with no session, so it carries
// a signature over the user id. It can turn the email off and nothing else.

import { createHmac, timingSafeEqual } from "node:crypto";

export const digestSecret = (): string | null => process.env.DIGEST_SECRET?.trim() || null;

const sign = (userId: string, secret: string) =>
  createHmac("sha256", secret).update(`unsubscribe:${userId}`).digest("base64url");

export function unsubscribeUrl(siteUrl: string, userId: string, secret: string): string {
  const url = new URL("/api/digest/unsubscribe", siteUrl);
  url.searchParams.set("u", userId);
  url.searchParams.set("t", sign(userId, secret));
  return url.toString();
}

export function validToken(userId: string, token: string, secret: string): boolean {
  const want = Buffer.from(sign(userId, secret));
  const got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got);
}
