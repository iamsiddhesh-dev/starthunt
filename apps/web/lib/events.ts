// How far people get: a short, fixed list of things that happened, sent to
// PostHog by a plain fetch. No SDK, no cookie, nothing stored in the browser and
// no session recording.
//
// An event carries its name, whether the screen is a phone's, and for a search
// how many jobs it showed. Never text, a file name, a job or an account. The id
// that joins the events of one visit lives in memory and is gone on reload.
//
// Does nothing until NEXT_PUBLIC_POSTHOG_KEY is set.

export type UsageEvent =
  | "home_viewed"
  | "chat_opened"
  | "resume_attached"
  | "upload_refused"
  | "search_finished"
  | "job_opened"
  | "apply_clicked"
  | "draft_asked"
  | "marked_applied"
  | "sign_in_clicked";

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";

let visit: string | undefined;

/** Someone who asked not to be tracked is not counted. */
const optedOut = () => {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
};

export function track(event: UsageEvent, counts: { jobs?: number } = {}): void {
  if (!KEY || typeof window === "undefined" || optedOut()) return;
  visit ??= crypto.randomUUID();
  const body = JSON.stringify({
    api_key: KEY,
    event,
    distinct_id: visit,
    timestamp: new Date().toISOString(),
    properties: {
      ...(counts.jobs === undefined ? {} : { jobs: counts.jobs }),
      phone: window.matchMedia("(max-width: 767.98px)").matches,
      // No person is made for this visit, and no place is worked out for it.
      $process_person_profile: false,
      $geoip_disable: true,
    },
  });
  const send = () =>
    void fetch(`${HOST}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      credentials: "omit",
      // Still sent when the tap that caused it leaves the page.
      keepalive: true,
    }).catch(() => {});
  // Never in the way of what the person is doing.
  if (window.requestIdleCallback) window.requestIdleCallback(send, { timeout: 2_000 });
  else window.setTimeout(send, 500);
}
