// One key per opening, so the same job listed by two sources is shown once.

const LEGAL = new Set([
  "inc", "incorporated", "llc", "ltd", "limited", "gmbh", "corp", "corporation",
  "co", "pvt", "private", "plc", "bv", "ag", "sa",
]);

function words(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}+#]+/u)
    .filter(Boolean);
}

/** Company and title, normalized. Null when either has nothing to compare. */
export function dedupeKey(companyName: string, title: string): string | null {
  const company = words(companyName);
  // Only from the end: "Co" inside a name is a word, not a legal form.
  while (company.length > 1 && LEGAL.has(company[company.length - 1])) company.pop();
  const role = words(title);
  if (company.length === 0 || role.length === 0) return null;
  return `${company.join(" ")}|${role.join(" ")}`;
}
