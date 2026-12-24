// What leaves the browser about a visit, and when nothing does.

import { afterEach, describe, expect, it, vi } from "vitest";

const sent: { url: string; init: RequestInit }[] = [];

async function load(env: { key?: string; privacy?: Partial<{ doNotTrack: string; globalPrivacyControl: boolean }> }) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", env.key ?? "");
  vi.stubGlobal("window", {
    matchMedia: () => ({ matches: true }),
    requestIdleCallback: (run: () => void) => run(),
  });
  vi.stubGlobal("navigator", { doNotTrack: null, ...env.privacy });
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return Promise.resolve(new Response());
  });
  return (await import("@/lib/events")).track;
}

const body = (i: number) => JSON.parse(sent[i].init.body as string);

afterEach(() => {
  sent.length = 0;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("usage events", () => {
  it("sends nothing without a project key", async () => {
    (await load({}))("chat_opened");
    expect(sent).toEqual([]);
  });

  it("sends the name, the screen and a count, and nothing about the person", async () => {
    const track = await load({ key: "phc_test" });
    track("search_finished", { jobs: 12 });
    expect(sent[0].url).toBe("https://us.i.posthog.com/i/v0/e/");
    expect(sent[0].init.credentials).toBe("omit");
    expect(Object.keys(body(0)).sort()).toEqual(["api_key", "distinct_id", "event", "properties", "timestamp"]);
    expect(body(0).event).toBe("search_finished");
    expect(body(0).properties).toEqual({ jobs: 12, phone: true, $process_person_profile: false, $geoip_disable: true });
  });

  it("joins the events of one visit by an id made for it", async () => {
    const track = await load({ key: "phc_test" });
    track("home_viewed");
    track("chat_opened");
    expect(body(0).distinct_id).toBe(body(1).distinct_id);
    expect(body(0).distinct_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([{ doNotTrack: "1" }, { globalPrivacyControl: true }])("counts nobody who asked not to be: %j", async (privacy) => {
    (await load({ key: "phc_test", privacy }))("chat_opened");
    expect(sent).toEqual([]);
  });
});
