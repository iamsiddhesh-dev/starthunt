import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchJobs } from "../src/sources/ats/ashby";

afterEach(() => vi.unstubAllGlobals());

// Ashby's isRemote is true for most hybrid roles too.
describe("ashby remote flag", () => {
  it("goes by workplaceType, and by isRemote only without one", async () => {
    const jobs = [
      { title: "a", isRemote: true, workplaceType: "Hybrid" },
      { title: "b", isRemote: true, workplaceType: "Remote" },
      { title: "c", isRemote: true },
      { title: "d", isRemote: false, workplaceType: "OnSite" },
    ];
    vi.stubGlobal("fetch", async () => Response.json({ jobs }));
    const got = await fetchJobs("acme");
    expect(got?.map((j) => j.isRemote)).toEqual([false, true, true, false]);
  });
});
