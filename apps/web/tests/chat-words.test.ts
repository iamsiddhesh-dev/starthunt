import { describe, expect, it } from "vitest";
import { ago, jobFacts, jobMeta, listed, uploadProblem } from "@/components/chat/words";

describe("a job's lines", () => {
  it("names company, place and kind of work", () => {
    expect(jobMeta({ company: "Acme", location: "Pune", workLabel: "hybrid" })).toBe("Acme · Pune · Hybrid");
    expect(jobMeta({ company: "Acme", location: null, workLabel: null })).toBe("Acme");
  });

  it("does not say remote twice", () => {
    expect(jobMeta({ company: "Acme", location: "Remote, India", workLabel: "remote" })).toBe("Acme · Remote, India");
  });

  it("says how sure we are that the job is open", () => {
    expect(jobFacts({ teamSize: 18, hiringSignal: "verified" })).toBe("Team of 18, opening verified");
    expect(jobFacts({ teamSize: null, hiringSignal: "inferred" })).toBe("Opening inferred");
  });
});

describe("how long ago", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  it.each([
    ["2026-12-24T11:59:40Z", "1m"],
    ["2026-12-24T11:15:00Z", "45m"],
    ["2026-12-24T07:00:00Z", "5h"],
    ["2026-12-15T12:00:00Z", "9d"],
  ])("%s is %s", (iso, shown) => {
    expect(ago(iso, now)).toBe(shown);
  });
});

describe("past chats", () => {
  const threads = [
    { id: "a", title: null },
    { id: "b", title: "📎 cv.pdf" },
    { id: "c", title: null },
  ];

  it("leaves out empty ones, and drops the paperclip from a name", () => {
    expect(listed(threads, null).map((t) => t.name)).toEqual(["cv.pdf"]);
  });

  it("keeps the empty one they are in", () => {
    expect(listed(threads, "c").map((t) => t.name)).toEqual(["cv.pdf", "New chat"]);
  });
});

describe("a file that was not taken", () => {
  it("gives the reason", () => {
    expect(uploadProblem("too-big")).toContain("over 4 MB");
    // Vercel's own answer to a body it will not read.
    expect(uploadProblem(413)).toContain("over 4 MB");
    expect(uploadProblem(400, "Unsupported resume file type: png.")).toBe(
      "I couldn't open that one. Unsupported resume file type: png.",
    );
    expect(uploadProblem(429, "no more model time today")).toBe("no more model time today");
    expect(uploadProblem(503, "Give it a minute.")).toBe("Give it a minute.");
    expect(uploadProblem(500)).toContain("Try another file");
  });
});
