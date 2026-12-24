// What someone types as their GitHub name goes into an address that is called
// with our own token, so anything that is not a name must never get that far.

import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchGithubProfile, parseGithubUsername } from "@/lib/profile/github";

afterEach(() => vi.unstubAllGlobals());

describe("parseGithubUsername", () => {
  it.each([
    ["octocat", "octocat"],
    [" @octo-cat ", "octo-cat"],
    ["https://github.com/octocat", "octocat"],
    ["github.com/octocat/some-repo?tab=readme", "octocat"],
    ["work_acme", "work_acme"],
  ])("reads %j", (typed, name) => {
    expect(parseGithubUsername(typed)).toBe(name);
  });

  it.each(["../user", "..", "../orgs/acme", "octocat/../../user", "a?b", "a#b", "two words", "-dash", "", "x".repeat(40)])(
    "refuses %j",
    (typed) => {
      expect(parseGithubUsername(typed)).toBeNull();
    },
  );
});

describe("fetchGithubProfile", () => {
  it("asks nothing of GitHub for something that is not a name", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    await expect(fetchGithubProfile("../user")).rejects.toThrow("not a GitHub username");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("gives up on a GitHub that does not answer", async () => {
    const signals: unknown[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      signals.push(init.signal);
      return Response.json(signals.length === 1 ? { name: "Octo", bio: null, public_repos: 0 } : []);
    });
    await fetchGithubProfile("octocat");
    expect(signals).toHaveLength(2);
    for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
  });
});
