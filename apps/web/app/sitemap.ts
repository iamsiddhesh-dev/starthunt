import type { MetadataRoute } from "next";
import { PAGES, SITE_URL } from "@/lib/site";

// The pages meant to be found in a search.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/` }, ...PAGES.map(({ href }) => ({ url: SITE_URL + href }))];
}
