// For errors a catch block handles: Next's hook only sees the ones that escape,
// so without this a failed chat turn is never reported.

import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";
import { looksLikeQuotaOrServerError } from "@/lib/llm";

export function reportError(err: unknown, where: string): void {
  // A full free tier is expected here, and would use up Sentry's allowance.
  // A database error quotes its values, which can look like a status code.
  const isQuery = err instanceof Error && err.message.startsWith("Failed query");
  if (!isQuery && looksLikeQuotaOrServerError(err)) return;

  Sentry.captureException(err, { tags: { where } });
  try {
    // Vercel may freeze the function once the response is out.
    after(() => Sentry.flush(2000));
  } catch {
    // Not inside a request (a script or a test): nothing will freeze.
  }
}
