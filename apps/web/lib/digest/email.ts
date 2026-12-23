// The words of the daily email. Job titles and company names come from strangers,
// so they are escaped, and only web links are linked.

import { withoutEmDashes } from "@starthunt/core";

export interface DigestJob {
  title: string;
  company: string;
  location: string | null;
  applyUrl: string | null;
  score: number;
  why: string;
}

export interface DigestFollowup {
  title: string;
  company: string;
}

export interface DigestEmail {
  subject: string;
  text: string;
  html: string;
}

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const clean = (s: string) => withoutEmDashes(s.replace(/\s+/g, " ").trim());
const webLink = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function renderDigest(input: {
  jobs: DigestJob[];
  followups: DigestFollowup[];
  siteUrl: string;
  unsubscribeUrl: string;
}): DigestEmail {
  const { jobs, followups, siteUrl, unsubscribeUrl } = input;
  const subject = [
    jobs.length ? count(jobs.length, "new job for you", "new jobs for you") : "",
    followups.length ? count(followups.length, "follow-up due", "follow-ups due") : "",
  ]
    .filter(Boolean)
    .join(", ");

  const text: string[] = [];
  const html: string[] = [];
  if (jobs.length) {
    text.push("New since your last email:", "");
    html.push("<h2>New since your last email</h2>");
    for (const job of jobs) {
      const head = clean(`${job.title} at ${job.company}`);
      const meta = [job.location ? clean(job.location) : "", `fit ${Math.round(job.score)}/100`].filter(Boolean).join(", ");
      const link = webLink(job.applyUrl);
      text.push(head, meta, clean(job.why), ...(link ? [link] : []), "");
      html.push(
        `<p><strong>${link ? `<a href="${escape(link)}">${escape(head)}</a>` : escape(head)}</strong><br>` +
          `${escape(meta)}<br>${escape(clean(job.why))}</p>`,
      );
    }
  }
  if (followups.length) {
    text.push("Time to follow up:", "");
    html.push("<h2>Time to follow up</h2><ul>");
    for (const f of followups) {
      const line = clean(`${f.title} at ${f.company}`);
      text.push(`- ${line}`);
      html.push(`<li>${escape(line)}</li>`);
    }
    text.push("");
    html.push("</ul>");
  }

  text.push(`Open startHunt: ${siteUrl}`, "", `Stop these emails: ${unsubscribeUrl}`);
  html.push(
    `<p><a href="${escape(siteUrl)}">Open startHunt</a></p>`,
    `<p style="font-size:12px;color:#666">You turned on the daily email. <a href="${escape(unsubscribeUrl)}">Stop these emails</a>.</p>`,
  );

  return {
    subject,
    text: text.join("\n"),
    html: `<!doctype html><html><body style="font-family:sans-serif;max-width:560px;line-height:1.5">${html.join("")}</body></html>`,
  };
}
