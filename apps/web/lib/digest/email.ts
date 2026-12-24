// The daily email: its words and its look. Job titles and company names come from
// strangers, so they are escaped, and only web links are linked.
//
// Mail apps need tables, inline styles, system fonts and a picture that is not an
// SVG, and have their own dark modes, so this is a plain light page.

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
  appliedAt: Date | null;
}

export interface DigestEmail {
  subject: string;
  text: string;
  html: string;
}

const INK = "#17161a";
const SOFT = "#55525b";
const LINE = "#dedad2";
const PAPER = "#f6f4ef";
const RED = "#c8372b";
const HEAD = "Rockwell, 'Roboto Slab', Georgia, serif";
const TEXT = "'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const clean = (s: string) => withoutEmDashes(s.replace(/\s+/g, " ").trim());
const webLink = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const day = (date: Date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

const row = (inner: string, style = "") => `<tr><td style="padding:0;${style}">${inner}</td></tr>`;
const table = (rows: string, style = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;${style}"><tbody>${rows}</tbody></table>`;
const words = (value: string, style: string, tag = "p") =>
  `<${tag} style="margin:0;font-size:16px;line-height:1.5;${style}">${value}</${tag}>`;
const link = (label: string, url: string, style = "") => `<a href="${escape(url)}" style="color:${INK};${style}">${label}</a>`;

function jobRow(job: DigestJob) {
  const url = webLink(job.applyUrl);
  const title = escape(clean(job.title));
  const under = "text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px";
  return row(
    words(url ? link(title, url, under) : title, "font-size:18px;line-height:1.35;font-weight:600") +
      words(escape([job.company, job.location ?? ""].map(clean).filter(Boolean).join(", ")), `margin-top:4px;color:${SOFT}`) +
      words(`<strong style="font-weight:600">${Math.round(job.score)}% match.</strong> ${escape(clean(job.why))}`, "margin-top:10px"),
    `padding:20px 0;border-top:1px solid ${LINE}`,
  );
}

function followupRow(f: DigestFollowup) {
  return row(
    words(escape(clean(`${f.title}, ${f.company}`)), "font-weight:600") +
      (f.appliedAt ? words(`You applied on ${day(f.appliedAt)}.`, `margin-top:3px;color:${SOFT}`) : ""),
    `padding:16px 0;border-top:1px solid ${LINE}`,
  );
}

export function renderDigest(input: {
  jobs: DigestJob[];
  followups: DigestFollowup[];
  siteUrl: string;
  unsubscribeUrl: string;
}): DigestEmail {
  const { jobs, followups, siteUrl, unsubscribeUrl } = input;
  const chatUrl = `${siteUrl}/chat`;
  const privacyUrl = `${siteUrl}/privacy`;
  const subject = [
    jobs.length ? count(jobs.length, "new job for you", "new jobs for you") : "",
    followups.length ? count(followups.length, "follow-up due", "follow-ups due") : "",
  ]
    .filter(Boolean)
    .join(", ");

  const title = jobs.length
    ? count(jobs.length, "new job that fits you", "new jobs that fit you")
    : count(followups.length, "follow-up due today", "follow-ups due today");
  const lead = jobs.length
    ? "New since your last email, best match first."
    : "A short note now can bring your application back to the top.";
  const action = jobs.length ? "See them in the chat" : "Write the follow-ups";
  const why = "You get this because you turned on the daily email. It only comes when there is something new.";
  // What a mail app shows beside the subject.
  const preview = jobs.length
    ? `${jobs[0].title} at ${jobs[0].company}, ${Math.round(jobs[0].score)}% match`
    : followups[0]
      ? `${followups[0].title} at ${followups[0].company}`
      : "";

  const text = [title, lead, ""];
  for (const job of jobs) {
    const url = webLink(job.applyUrl);
    text.push(
      clean(`${job.title} at ${job.company}`),
      ...(job.location ? [clean(job.location)] : []),
      `${Math.round(job.score)}% match. ${clean(job.why)}`.trim(),
      ...(url ? [url] : []),
      "",
    );
  }
  if (followups.length) {
    if (jobs.length) text.push("Time to follow up:", "");
    for (const f of followups) {
      text.push(`- ${clean(`${f.title} at ${f.company}`)}${f.appliedAt ? `. You applied on ${day(f.appliedAt)}.` : ""}`);
    }
    text.push("");
  }
  text.push(`${action}: ${chatUrl}`, "", why, `Stop these emails: ${unsubscribeUrl}`, `Privacy: ${privacyUrl}`);

  const body = [
    row(
      `<table role="presentation" cellpadding="0" cellspacing="0"><tbody><tr><td style="padding:0 9px 0 0"><img src="${escape(siteUrl)}/email-seal.png" width="24" height="24" alt="" style="display:block"></td><td style="padding:0;font-family:${HEAD};font-weight:700;font-size:18px">startHunt</td></tr></tbody></table>`,
      "padding-bottom:28px",
    ),
    row(
      words(escape(title), `font-family:${HEAD};font-size:28px;line-height:1.2`, "h1") +
        words(escape(lead), `margin-top:8px;color:${SOFT}`),
      "padding-bottom:24px",
    ),
    ...jobs.map(jobRow),
    ...(followups.length && jobs.length
      ? [row(words("Time to follow up", `font-family:${HEAD};font-size:20px;line-height:1.3`, "h2"), "padding:28px 0 16px")]
      : []),
    ...followups.map(followupRow),
    row(
      `<a href="${escape(chatUrl)}" style="display:inline-block;padding:14px 22px;border-radius:12px;background:${RED};color:#ffffff;font-size:16px;line-height:1.25;font-weight:600;text-decoration:none">${action}</a>`,
      `padding:24px 0 8px;border-top:1px solid ${LINE}`,
    ),
  ].join("");

  const card = table(row(table(body), "padding:32px 28px"), `max-width:600px;background:#ffffff;color:${INK};font-family:${TEXT};text-align:left`);
  const foot = `<p style="max-width:520px;margin:20px auto 0;padding:0 12px;font-family:${TEXT};font-size:14px;line-height:1.6;color:${SOFT};text-align:center">${why} ${link("Stop these emails", unsubscribeUrl)} or read our ${link("privacy page", privacyUrl)}.</p>`;

  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:${PAPER}">` +
    `<div style="display:none;max-height:0;overflow:hidden">${escape(clean(preview))}</div>` +
    table(`<tr><td align="center" style="padding:24px 12px">${card}${foot}</td></tr>`, `background:${PAPER}`) +
    `</body></html>`;

  return { subject, text: text.join("\n"), html };
}
