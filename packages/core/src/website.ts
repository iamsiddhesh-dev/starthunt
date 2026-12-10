// One spelling per company website, so `companies.website` can be unique.
//
// Lowercase, https, no `www.`, no query or fragment, no trailing slash. The
// PATH IS KEPT on purpose: some sources give a LinkedIn or GitHub page as the
// website, and dropping the path would merge every such company into one.
//
// The same rule exists twice: here for code that writes companies, and as SQL
// for the migration that cleaned up the rows already stored. A test runs both
// on the same inputs, so they cannot drift apart unnoticed.

export function normalizeWebsite(url: string | null | undefined): string | null {
  if (url == null) return null;
  const stripped = url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[?#][\s\S]*$/, ""); // to the end, across newlines, as in Postgres
  const rest = trimTrailingSlashes(stripped);
  return rest ? `https://${rest}` : null;
}

// A loop, not /\/+$/: on input like "a////…/b" that regex retries from every
// slash and takes time quadratic in the length. Website values come from
// outside sources, so that is a real slowdown, not a theoretical one.
function trimTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47 /* "/" */) end--;
  return s.slice(0, end);
}

/** The SQL twin of `normalizeWebsite`, for a column or expression `col`. */
export function normalizeWebsiteSql(col: string): string {
  const stripped =
    `regexp_replace(regexp_replace(regexp_replace(regexp_replace(` +
    `lower(btrim(${col}, E' \\t\\r\\n')), '^https?://', ''), '^www\\.', ''), '[?#].*$', ''), '/+$', '')`;
  return `'https://' || nullif(${stripped}, '')`;
}
