// A pretend API for the browser tests. It runs inside the page and answers
// /api/*, so a chat reply can be streamed, held open or cut off at will.

import type { Page } from "@playwright/test";
import type { ChatEvent, RankedMatch } from "@starthunt/core";

export interface Fake {
  guest?: boolean;
  /** The stored thread. None means a visitor who has said nothing. */
  messages?: object[];
  /** What the next message is answered with. */
  stream?: ChatEvent[];
  /** The reply stays open after `stream`, until it is asked to stop. */
  holds?: boolean;
  /** One follow-up is due, and marking it sent never gets through. */
  followupFails?: boolean;
  /** The sign-out request does not arrive until the page sets __online. */
  signOutFails?: boolean;
  emailOn?: boolean;
  /** The stored thread cannot be fetched until the page sets __online. */
  threadFails?: boolean;
  /** The chats are asked for and never answered. */
  hangs?: boolean;
}

const job = (i: number, score: number, title: string, company: string): RankedMatch => ({
  jobId: `j${i}`,
  matchId: `m${i}`,
  score,
  title,
  company,
  location: "Pune",
  workLabel: "hybrid",
  isRemote: false,
  applyUrl: "https://example.com/apply",
  teamSize: 18,
  ycBatch: null,
  source: "test",
  vectorScore: 0.5,
  leadProof: "Your internship, where you rebuilt the filters page.",
  leadProofType: "experience",
  standoutProject: null,
  gaps: ["They mention Playwright tests."],
  rationale: "They want React and TypeScript.",
  hiringSignal: "verified",
});

export const JOBS = [
  job(0, 86, "Frontend Engineer, New Grad", "Kitefield Labs"),
  job(1, 81, "Product Engineer", "Brasswing"),
  job(2, 78, "Full Stack Developer", "Loamly"),
  job(3, 74, "Software Engineer I, Web", "Ottergrid"),
  job(4, 71, "Design Systems Engineer", "Pebblecast"),
  job(5, 68, "Junior Web Developer", "Tallowby"),
];

export const FOUND = [
  { id: "1", role: "user", kind: "text", text: "find me frontend roles" },
  { id: "2", role: "assistant", kind: "jobs", text: "", jobs: JOBS },
  { id: "3", role: "assistant", kind: "text", text: "6 roles worth a look. I'd start with this one." },
];

const DRAFTS = {
  email: { subject: "Application: Frontend Engineer", body: "Hi Kitefield Labs team,\n\nI am applying." },
  linkedin: { body: "Hi, I saw the role. Could we talk this week?" },
};

/** Load the site with this API behind it. */
export async function serve(page: Page, fake: Fake = {}) {
  await page.route("**/_vercel/**", (route) => route.fulfill({ body: "" }));
  await page.route("**/*.sentry.io/**", (route) => route.abort());
  await page.addInitScript(
    ({ fake, drafts }) => {
      const real = window.fetch;
      // Signing out is a full page load, so it is remembered across one.
      if (sessionStorage.getItem("fake_out")) fake = { ...fake, guest: true, messages: undefined };
      window.fetch = async (input, init) => {
        const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url, location.href);
        if (!url.pathname.startsWith("/api/")) return real(input, init);
        const json = (body: object) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
        if (url.pathname === "/api/chat/stop") {
          (window as { __stop?: () => void }).__stop?.();
          return json({ stopping: true });
        }
        if (url.pathname === "/api/chat" && fake.holds) {
          const line = (event: ChatEvent) => new TextEncoder().encode(JSON.stringify(event) + "\n");
          return new Response(
            new ReadableStream({
              start(controller) {
                for (const event of fake.stream ?? []) controller.enqueue(line(event));
                (window as { __stop?: () => void }).__stop = () => {
                  controller.enqueue(line({ type: "text", message: "Here is the first half", stopped: true }));
                  controller.close();
                };
              },
            }),
          );
        }
        if (url.pathname === "/api/chat") {
          return new Response((fake.stream ?? []).map((e) => JSON.stringify(e) + "\n").join(""));
        }
        if (url.pathname === "/api/conversations" && !init?.method && fake.hangs) return new Promise<Response>(() => {});
        if (fake.threadFails && url.pathname.startsWith("/api/conversations/") && !(window as { __online?: boolean }).__online) {
          return new Response("{}", { status: 500 });
        }
        if (url.pathname === "/api/conversations" && !init?.method) {
          return json({ conversations: fake.messages ? [{ id: "c1" }] : [] });
        }
        if (url.pathname === "/api/conversations/someone-elses") return new Response("{}", { status: 404 });
        if (url.pathname.startsWith("/api/conversations/")) {
          return json({ id: "c1", messages: fake.messages ?? [], running: null });
        }
        if (url.pathname === "/api/applications" && fake.followupFails) throw new TypeError("offline");
        if (url.pathname === "/api/account/sign-out") {
          if (fake.signOutFails && !(window as { __online?: boolean }).__online) throw new TypeError("offline");
          sessionStorage.setItem("fake_out", "1");
          return json({ ok: true });
        }
        const answers: Record<string, object> = {
          "/api/account": {
            authConfigured: true,
            signedIn: !fake.guest,
            email: fake.guest ? null : "meera@example.com",
            displayName: fake.guest ? null : "Meera Nair",
            avatarUrl: null,
            hasSignedInBefore: false,
          },
          "/api/usage": {
            signedIn: !fake.guest,
            byokAvailable: true,
            keys: [],
            usage: { chat_turn: { used: 3, limit: 10, exempt: false }, search: { used: 1, limit: 1, exempt: false } },
            signedInLimits: { chat_turn: 50, search: 10 },
            threads: { live: [], archived: [] },
          },
          "/api/since-last-visit": {
            newJobs: 0,
            closest: [],
            followups: fake.followupFails ? [{ id: "a1", company: "Kitefield Labs", title: "Frontend Engineer", status: "applied" }] : [],
          },
          "/api/digest": { eligible: true, enabled: !!fake.emailOn },
          "/api/drafts": { drafts },
        };
        return json(answers[url.pathname] ?? { ok: true });
      };
    },
    { fake, drafts: DRAFTS },
  );
}

/** Open the chat at its own address. */
export async function openChat(page: Page, fake: Fake = {}) {
  await serve(page, fake);
  await page.goto("/chat");
  await page.getByPlaceholder("Type a message").waitFor();
}

export async function say(page: Page, text: string) {
  await page.getByPlaceholder("Type a message").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}
