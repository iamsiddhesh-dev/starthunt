// One made-up job hunt, for the scripts that take pictures of the real app. The
// API is faked in the page, so no database and no model is touched. The person
// and the companies do not exist.

import { spawn } from "node:child_process";
import { join } from "node:path";

const job = (i, score, title, company, location, workLabel, more = {}) => ({ jobId: `j${i}`, matchId: `m${i}`, score, title, company, location, workLabel, isRemote: workLabel === "remote", applyUrl: "https://example.com/apply", teamSize: 18, ycBatch: null, source: "test", vectorScore: 0.5, leadProof: "The filters page you rebuilt at Fieldnote.", leadProofType: "experience", standoutProject: null, gaps: [], rationale: "They want React and TypeScript.", hiringSignal: "verified", ...more });
export const JOBS = [
  job(0, 86, "Frontend Engineer, New Grad", "Kitefield Labs", "Bengaluru", "hybrid", { rationale: "They want React and TypeScript and say new grads can apply. Your six months at Fieldnote covers both.", leadProof: "The filters page you rebuilt at Fieldnote. It is the same kind of work their team describes, and you can show it.", gaps: ["They mention Playwright tests. You haven't used it, so talk about the Jest tests you wrote."] }),
  job(1, 81, "Product Engineer, Early Career", "Brasswing", "India", "remote"), job(2, 78, "Full Stack Developer", "Loamly", "Pune", "onsite"),
  job(3, 74, "Software Engineer I, Web", "Ottergrid", "Asia", "remote"), job(4, 71, "Design Systems Engineer", "Pebblecast", "Bengaluru", "hybrid"), job(5, 68, "Junior Web Developer", "Tallowby", "Bengaluru", "onsite"),
];
const DRAFTS = { email: { subject: "Frontend role, and a filters page I rebuilt", body: "Hi Kitefield team,\n\nI saw your new grad frontend opening. At Fieldnote I spent six months in React and TypeScript, and rebuilt the filters page that customers use every day.\n\nI'd like to do that kind of work with you. Could we talk for 15 minutes this week?\n\nMeera" }, linkedin: { body: "Hi, I saw the new grad frontend role at Kitefield. I rebuilt the filters page at Fieldnote in React and TypeScript. Could we talk this week?" } };
export const SINCE = { newJobs: 12, closest: [], followups: [{ id: "a1", status: "applied", companyName: "Kitefield Labs", company: "Kitefield Labs", roleTitle: "Frontend Engineer, New Grad", title: "Frontend Engineer, New Grad", appliedAt: "2026-12-17T08:00:00Z", nextFollowupAt: "2026-12-24T08:00:00Z" }] };
const fake = ({ drafts, since }) => {
  const real = window.fetch, held = {}; let out;
  window.__go = (k) => held[k]?.();
  window.__say = (...events) => events.forEach((e) => out.enqueue(new TextEncoder().encode(JSON.stringify(e) + "\n")));
  window.__end = () => out.close();
  const hold = (k) => new Promise((r) => (held[k] = r));
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url ?? input, location.href);
    if (!url.pathname.startsWith("/api/")) return real(input, init);
    const json = (b) => new Response(JSON.stringify(b), { headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/chat") return new Response(new ReadableStream({ start: (c) => { out = c; } }));
    if (url.pathname === "/api/profile") { await hold("profile"); return json({ ok: true, playback: "read", notes: [], canSearch: true }); }
    if (url.pathname === "/api/drafts") { await hold("drafts"); return json({ drafts }); }
    if (url.pathname === "/api/conversations" && !init?.method) return json({ conversations: [] });
    return json({ "/api/account": { authConfigured: true, signedIn: true, email: "meera@example.com", displayName: "Meera Nair", avatarUrl: null, hasSignedInBefore: true }, "/api/usage": { signedIn: true, byokAvailable: true, keys: [], usage: { chat_turn: { used: 3, limit: 50, exempt: false }, search: { used: 1, limit: 10, exempt: false } }, signedInLimits: { chat_turn: 50, search: 10 }, threads: { live: [], archived: [] } }, "/api/since-last-visit": since ?? { newJobs: 0, closest: [], followups: [] }, "/api/digest": { eligible: true, enabled: true } }[url.pathname] ?? { ok: true });
  };
};

/** Serve the production build. Resolves to what stops it. */
export async function serve(port) {
  const child = spawn(process.execPath, [join("node_modules", "next", "dist", "bin", "next"), "start", "-p", String(port)], {
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await fetch(`http://localhost:${port}`).then((r) => r.ok, () => false)) return () => child.kill();
  }
  child.kill();
  throw new Error("next start did not answer. Run `next build` first.");
}

/** A chat with this API behind it, open and ready to type in. */
export async function openChat(browser, { port, viewport, phone = false, scale = 2, since, css = "" }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, baseURL: `http://localhost:${port}` });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => console.error("page error:", e.message.slice(0, 200)));
  await page.route("**/_vercel/**", (r) => r.fulfill({ body: "" }));
  await page.route(/sentry\.io|posthog/, (r) => r.abort());
  await page.addInitScript(fake, { drafts: DRAFTS, since });
  await page.goto("/chat");
  await page.addStyleTag({ content: `*{caret-color:transparent!important}${css}` });
  await page.getByPlaceholder("Type a message").waitFor();
  await page.waitForTimeout(1500);
  return page;
}

export const RESUME = { name: "meera-nair-resume.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 example") };
export const READ_IT = "Read it. You're strongest in React, with one internship at Fieldnote. What kind of role do you want, and where?";
export const ASK = "Frontend, in Bengaluru or remote";
export const STEPS = ["Looking through the job database", "Read 16 of 24 job posts"];
export const FOUND = "6 roles worth a look. I'd start with this one.";
