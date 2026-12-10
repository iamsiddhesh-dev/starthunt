import * as Sentry from "@sentry/nextjs";

export async function register() {
  // Everything server-side runs on Node, the proxy included: no edge config.
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config");
}

// Errors thrown by route handlers, server components and the proxy.
export const onRequestError = Sentry.captureRequestError;
