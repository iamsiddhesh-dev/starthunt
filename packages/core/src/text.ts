// Job description text, as the gates, the embedder and the re-rank read it.

export function stripHtml(s: string): string {
  return s
    // No "<" inside a tag: with it, a run of unclosed "<" took quadratic time.
    .replace(/<[^<>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    // Last, so "&amp;lt;" stays the text "&lt;" instead of being decoded twice.
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function jobEmbeddingText(j: {
  title: string;
  companyName: string;
  location: string | null;
  teamSize: number | null;
  description: string | null;
}): string {
  const desc = j.description ? stripHtml(j.description).slice(0, 2000) : "";
  return `${j.title}\n${j.companyName} — ${j.location ?? "location n/a"} — team ${j.teamSize ?? "?"}\n${desc}`;
}
