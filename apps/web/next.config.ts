import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@starthunt/core", "@starthunt/db", "@starthunt/llm"],
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  // With a token (Vercel), maps are uploaded so Sentry shows our files and
  // lines, then removed so the site does not serve them. Without one (CI, a
  // local build) none are made.
  sourcemaps: process.env.SENTRY_AUTH_TOKEN ? { deleteSourcemapsAfterUpload: true } : { disable: true },
  silent: !process.env.CI,
  telemetry: false,
});
