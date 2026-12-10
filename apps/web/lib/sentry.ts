// One set of Sentry settings for the browser and the server.
//
// This app handles resumes and chat messages, and Sentry 11 collects cookies,
// headers, bodies and AI prompts unless told not to. Everything that can carry
// user data is off: an error report is the error, its stack and the route.

import type { BrowserOptions } from "@sentry/nextjs";
import { redactApiKeys } from "@/lib/keys/redact";

// Where an error message starts quoting data: Drizzle appends the query's
// values, and the AI SDK appends what the model received or wrote.
const QUOTED_DATA = /\s*(params|Value|Text|Response):[\s\S]*$/;

/** An error message that is safe to send out. */
export function scrubMessage(message: string): string {
  return redactApiKeys(message.replace(QUOTED_DATA, "")).slice(0, 300);
}

export const sentryOptions = {
  // No DSN (CI, a fresh clone) means nothing is sent.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Errors are all kept; one request in twenty is traced.
  tracesSampleRate: 0.05,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    stackFrameVariables: false,
  },
  // Console lines are kept as breadcrumbs by default, and ours print whole
  // errors, query values included.
  beforeBreadcrumb: (breadcrumb) => (breadcrumb.category === "console" ? null : breadcrumb),
  beforeSend: (event) => {
    if (event.message) event.message = scrubMessage(event.message);
    for (const exception of event.exception?.values ?? []) {
      if (exception.value) exception.value = scrubMessage(exception.value);
    }
    return event;
  },
} satisfies BrowserOptions;
