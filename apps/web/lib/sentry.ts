// One set of Sentry settings for the browser and the server.
//
// This app handles resumes and chat messages, and Sentry 11 collects cookies,
// headers, bodies and AI prompts unless told not to. Everything that can carry
// user data is off: an error report is the error, its stack and the route.

import type { BrowserOptions } from "@sentry/nextjs";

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
} satisfies BrowserOptions;
