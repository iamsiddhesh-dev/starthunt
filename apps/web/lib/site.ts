// What search results, link previews and browser tabs say about the site.

/** The live site. Link pictures, canonical addresses and the sitemap name it in full. */
export const SITE_URL = "https://starthunt-live.vercel.app";

export const SITE_TITLE = "startHunt: startup jobs that fit your resume";

/** How every other page is titled. */
export const TITLE_TEMPLATE = "%s · startHunt";
export const CHAT_NAME = "Chat";
export const CHAT_TITLE = TITLE_TEMPLATE.replace("%s", CHAT_NAME);

export const SITE_DESCRIPTION =
  "A free job-search agent for early-stage startup roles. Show it your resume. It finds the jobs worth applying to and tells you what to say.";

export const SOURCE_URL = "https://github.com/iamsiddhesh-dev/starthunt";

/** The pages linked from the first screen and from each other. */
export const PAGES = [
  { href: "/how-it-works", name: "How it works" },
  { href: "/privacy", name: "Privacy" },
  { href: "/terms", name: "Terms" },
];

/** Where people write. It is public: the error page and the legal pages show it. */
export const CONTACT_EMAIL = "siddheshkasat.sk@gmail.com";
