import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@starthunt/core"],
};

export default withSentryConfig(nextConfig, {
  // No auth token yet, so no source maps are uploaded: stack traces from
  // production show built code.
  sourcemaps: { disable: true },
  silent: !process.env.CI,
  telemetry: false,
});
