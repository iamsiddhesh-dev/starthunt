import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// /chat is left open on purpose: a crawler has to read the page to see that it
// asks not to be listed.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/auth/"] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
