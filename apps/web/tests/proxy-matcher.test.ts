// The files that browsers, phones and search engines fetch on their own carry no
// session, so refreshing one for them is a wasted trip to the auth server.

import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import { config } from "@/proxy";

const runs = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

describe("proxy matcher", () => {
  it.each(["/manifest.webmanifest", "/robots.txt", "/sitemap.xml", "/favicon.ico", "/icon.svg", "/seal.svg", "/icons/icon-192.png", "/opengraph-image.jpg"])(
    "leaves %s alone",
    (url) => expect(runs(url)).toBe(false),
  );

  it.each(["/", "/chat", "/auth/callback", "/api/chat", "/api/account"])("runs on %s", (url) => {
    expect(runs(url)).toBe(true);
  });
});
