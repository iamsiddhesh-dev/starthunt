import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchJobs as greenhouse } from "../src/sources/ats/greenhouse";
import { fetchJobs as workable } from "../src/sources/ats/workable";

afterEach(() => vi.unstubAllGlobals());

const answer = (body: unknown) => vi.stubGlobal("fetch", async () => Response.json(body));

describe("greenhouse", () => {
  it("removes markup that arrives escaped, and unescapes the text", async () => {
    answer({ jobs: [{ id: 1, content: "&lt;div class=&quot;x&quot;&gt;&lt;p&gt;R&amp;amp;D, 3+ years&amp;nbsp;experience&lt;/p&gt;&lt;/div&gt;" }] });
    const [job] = (await greenhouse("acme"))!;
    expect(job.description).toBe("R&D, 3+ years experience");
  });

  it("dates a job by first_published, not by its last edit", async () => {
    answer({ jobs: [{ id: 1, first_published: "2026-01-02T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" }, { id: 2, updated_at: "2026-12-01T00:00:00Z" }] });
    const jobs = (await greenhouse("acme"))!;
    expect(jobs.map((j) => j.postedAt?.toISOString().slice(0, 10))).toEqual(["2026-01-02", "2026-12-01"]);
  });
});

describe("workable", () => {
  it("reads the remote flag from telecommuting", async () => {
    answer({ jobs: [{ title: "a", telecommuting: true }, { title: "b", telecommuting: false }] });
    const jobs = (await workable("acme"))!;
    expect(jobs.map((j) => j.isRemote)).toEqual([true, false]);
  });
});
