// Is an apply link still open? A closed posting often answers 200 with a "no
// longer available" page, or redirects to the company's board.

import { UA } from "@starthunt/core";

export type LinkStatus = "ok" | "dead" | "unknown";

const MAX_BYTES = 256 * 1024;

const CLOSED = [
  "this job is no longer available",
  "this position is no longer available",
  "this job is no longer open",
  "this position is no longer open",
  "no longer accepting applications",
  "this job has expired",
  "this job posting has expired",
  "this position has been filled",
  "this job has been filled",
];

/** The page without `<script>` and `<style>`, whose strings are not shown to anyone. */
function visible(html: string): string {
  let out = html.toLowerCase();
  for (const tag of ["script", "style"]) {
    // indexOf, not a regex: unclosed tags made `<script[\s\S]*?</script>` quadratic.
    let kept = "";
    let from = 0;
    for (;;) {
      const open = out.indexOf(`<${tag}`, from);
      if (open === -1) break;
      kept += out.slice(from, open);
      const close = out.indexOf(`</${tag}`, open);
      from = close === -1 ? out.length : close + tag.length + 2;
    }
    out = kept + out.slice(from);
  }
  return out;
}

const segments = (u: URL) => u.pathname.split("/").filter(Boolean).length;

export function classifyLink(res: {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  body: string;
}): LinkStatus {
  if (res.status === 404 || res.status === 410) return "dead";
  // Blocked or broken says nothing about the posting.
  if (res.status < 200 || res.status >= 300) return "unknown";

  try {
    const asked = new URL(res.requestedUrl);
    const got = new URL(res.finalUrl || res.requestedUrl);
    if (got.searchParams.get("error") === "true") return "dead"; // Greenhouse
    // Sent from a posting back to the board or the home page.
    if (segments(asked) >= 2 && segments(got) <= 1 && segments(got) < segments(asked)) {
      if (asked.hostname === got.hostname) return "dead";
    }
  } catch {
    return "unknown";
  }

  const text = visible(res.body);
  return CLOSED.some((phrase) => text.includes(phrase)) ? "dead" : "ok";
}

async function readHead(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function checkLink(url: string, timeoutMs = 9000): Promise<LinkStatus> {
  try {
    const res = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
    const body = res.ok ? await readHead(res) : "";
    return classifyLink({ requestedUrl: url, finalUrl: res.url, status: res.status, body });
  } catch {
    return "unknown";
  }
}
