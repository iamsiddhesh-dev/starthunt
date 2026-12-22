import { afterEach, describe, expect, it, vi } from "vitest";
import { retryAfterMs } from "../src/errors";
import { keyName } from "../src/providers";
import { buildDraftPrompt } from "../src/prompts";

afterEach(() => vi.unstubAllEnvs());

describe("retryAfterMs", () => {
  it("reads the wait a provider writes into its message", () => {
    expect(retryAfterMs(new Error("Rate limit reached. Please try again in 1m2.5s."))).toBe(62_500);
    expect(retryAfterMs(new Error("retry in 3s"))).toBe(3000);
    expect(retryAfterMs(new Error("no idea"))).toBeNull();
  });
});

describe("keyName", () => {
  it("names a shared key by its place, and never by its content", () => {
    vi.stubEnv("GROQ_API_KEYS", "gsk_first_secret,gsk_second_secret");
    vi.stubEnv("GROQ_API_KEY", "");
    expect(keyName("groq", "gsk_second_secret")).toBe("groq:2");
    const own = keyName("groq", "gsk_somebody_elses");
    expect(own).toBe(keyName("groq", "gsk_somebody_elses"));
    expect(own).toMatch(/^groq:own-\d+$/);
    expect(keyName("groq", "gsk_another_one")).not.toBe(own);
  });
});

describe("job text in the draft prompt", () => {
  const prompt = (description: string) =>
    buildDraftPrompt(
      { name: null, githubUrl: null, headline: null, projects: [], experience: [] },
      { title: "t", company: "c", location: null, description, applyUrl: null },
      { leadProof: "p", leadProofType: "project", standoutProject: null, rationale: "r", gaps: [] },
      [],
    );

  it("drops tags and decodes entities once", () => {
    expect(prompt("<p>a &amp;lt; b</p>")).toContain("a &lt; b");
  });

  it("is quick on a long run of '<'", () => {
    const started = Date.now();
    prompt("<".repeat(200_000));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
