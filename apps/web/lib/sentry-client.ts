// The browser half of Sentry, in its own chunk so instrumentation-client.ts can
// load it after the page has loaded. Named imports, so the rest of the SDK is
// left out of that chunk.

import { captureException, init } from "@sentry/nextjs";
import { sentryOptions } from "@/lib/sentry";

export function startSentry(earlier: unknown[]): void {
  init(sentryOptions);
  for (const error of earlier) captureException(error);
}
