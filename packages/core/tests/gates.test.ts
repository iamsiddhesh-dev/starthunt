import { describe, expect, it } from "vitest";
import { applyJdGates, jobEmbeddingText, requiredYears, requiresActiveEnrollment, seniorityDefaults, stripHtml } from "../src";

describe("requiredYears", () => {
  it("reads the strictest requirement next to experience wording", () => {
    expect(requiredYears("<p>3+ years of experience. Leads need 6 years professional experience.</p>")).toBe(6);
    expect(requiredYears("2-4 years of industry experience")).toBe(2);
  });

  it.each([
    "3–5 years of experience",
    "3 — 5 years of experience",
    "3 to 5 years of experience",
    "3+ to 5+ years of experience",
    "3 - 5+ yrs experience",
    "3 yrs of professional work",
  ])("takes the lower end of %j", (text) => {
    expect(requiredYears(text)).toBe(3);
  });

  it("ignores years that are not a requirement", () => {
    expect(requiredYears("We were founded 6 years ago.")).toBeNull();
    expect(requiredYears("Our team has 30 years of combined experience.")).toBeNull();
    expect(requiredYears("Join us for the next 5 years")).toBeNull();
    expect(requiredYears(null)).toBeNull();
  });
});

describe("requiresActiveEnrollment", () => {
  it("catches roles that are only for current students", () => {
    expect(requiresActiveEnrollment("<li>Currently pursuing a B.Tech</li>")).toBe(true);
    expect(requiresActiveEnrollment("Open to final-year students")).toBe(true);
  });

  it("does not fire on a bare mention of students", () => {
    expect(requiresActiveEnrollment("We hire from top student communities.")).toBe(false);
    expect(requiresActiveEnrollment(null)).toBe(false);
  });
});

describe("seniorityDefaults", () => {
  it("gives a fresher two years of room and hides senior titles", () => {
    expect(seniorityDefaults(0)).toEqual({ maxYears: 2, dropSeniorTitles: true, dropInternships: false });
    expect(seniorityDefaults(1)).toEqual({ maxYears: 2, dropSeniorTitles: true, dropInternships: true });
    expect(seniorityDefaults(4)).toEqual({ maxYears: 5, dropSeniorTitles: false, dropInternships: true });
  });
});

describe("applyJdGates", () => {
  const row = (description: string | null) => ({ cand: { description } });
  const rows = [
    row("5+ years of experience"),
    row("1 year of experience"),
    row("Must be enrolled in a degree"),
    row(null),
  ];

  it("drops over-level and student-only roles, and counts each", () => {
    const r = applyJdGates(rows, 2, false);
    expect(r.kept).toEqual([rows[1], rows[3]]);
    expect(r).toMatchObject({ yearsDropped: 1, enrollmentDropped: 1 });
  });

  it("keeps student roles for a current student", () => {
    expect(applyJdGates(rows, 2, true).kept).toEqual([rows[1], rows[2], rows[3]]);
  });
});

describe("job text", () => {
  it("strips tags and entities", () => {
    expect(stripHtml("<p>A&nbsp;&amp;&nbsp;B</p>\n<br/> &lt;C&gt;")).toBe("A & B <C>");
  });

  it("decodes an entity once", () => {
    expect(stripHtml("write &amp;lt;br&amp;gt; for a break")).toBe("write &lt;br&gt; for a break");
  });

  it("stays fast on many unclosed brackets", () => {
    const hostile = "<".repeat(100_000);
    expect(stripHtml(hostile)).toBe(hostile);
  }, 2_000);

  it("builds the embedding input, with fallbacks and a length cap", () => {
    const job = { title: "SDE", companyName: "Acme", location: null, teamSize: null, description: "<b>hi</b>" };
    expect(jobEmbeddingText(job)).toBe("SDE\nAcme — location n/a — team ?\nhi");
    expect(jobEmbeddingText({ ...job, location: "Pune", teamSize: 4, description: null })).toBe(
      "SDE\nAcme — Pune — team 4\n",
    );
    expect(jobEmbeddingText({ ...job, description: "x".repeat(3000) }).split("\n")[2]).toHaveLength(2000);
  });
});
