import { describe, expect, it } from "vitest";
import { profileEmbeddingText } from "../src";

const nothing = { name: null, skills: [], projects: [], experience: [] };
const role = (summary: string, company = "Acme") => ({ title: "Engineer", company, duration: null, summary });
const summarised = (name: string | null, summary: string) =>
  profileEmbeddingText({ ...nothing, name, experience: [role(summary)] });

describe("profileEmbeddingText", () => {
  it("writes what they have done, in a fixed order, and not who they are", () => {
    const text = profileEmbeddingText({
      name: "Asha Rao",
      skills: ["Go", "SQL"],
      projects: [{ name: "p", description: "d", technologies: ["Go"] }],
      experience: [
        { title: "Engineer", company: "Acme", duration: "2019 - 2023", summary: "built it" },
        { title: "Intern", company: "Beta", duration: null, summary: "helped" },
      ],
      linkedinText: "li",
    });
    expect(text).toBe(
      [
        "Skills: Go, SQL",
        "Projects:\n- p: d (Go)",
        "Experience: Engineer at Acme (2019 - 2023) — built it",
        "Experience: Intern at Beta — helped",
        "LinkedIn export text:\nli",
      ].join("\n\n"),
    );
  });

  it("is never empty", () => {
    expect(profileEmbeddingText(nothing)).toBe("empty profile");
  });

  it.each([
    ["an email address", "Write to asha.rao+jobs@example.co.in today", "Write to today"],
    ["a web address", "Live at https://asha.dev/work and www.example.com/x now", "Live at and now"],
    ["a profile address", "Code on github.com/asharao daily", "Code on daily"],
    ["a phone number", "Call +91 98765 43210 or (020) 7946-0958.", "Call or ."],
  ])("takes %s out of the free text", (_, summary, expected) => {
    expect(summarised(null, summary)).toContain(`— ${expected}`);
  });

  it("keeps years and counts, which are not phone numbers", () => {
    const summary = "From 2019 - 2023 served 2000000 requests, 99.95 percent up";
    expect(summarised(null, summary)).toContain(summary);
  });

  it("takes their name out, however it is joined", () => {
    const text = profileEmbeddingText({
      ...nothing,
      name: "Asha Rao",
      projects: [{ name: "asha-rao.github.io", description: "ASHA's site, by asharao", technologies: ["HTML"] }],
      experience: [role("Ms Rao led it", "Asha Rao Consulting")],
    });
    expect(text.toLowerCase()).not.toContain("asha");
    expect(text).not.toContain("Rao");
  });

  it("takes a name only where it is written as one", () => {
    expect(summarised("Will Young", "Code that will scale for young firms. Will owns it.")).toContain(
      "— Code that will scale for young firms. owns it.",
    );
  });

  it("works for names beyond the English alphabet", () => {
    expect(summarised("Zoë Müller", "Zoë and Müller shipped it")).toContain("— and shipped it");
  });

  it("leaves skills alone even when one is their name", () => {
    expect(profileEmbeddingText({ ...nothing, name: "Ruby Lee", skills: ["Ruby", "Rails"] })).toBe("Skills: Ruby, Rails");
  });

  it("takes out the second name they are known by", () => {
    const text = profileEmbeddingText({ ...nothing, name: "Asha Rao", otherName: "Nimbus Fox", experience: [role("Nimbus wrote it")] });
    expect(text).not.toContain("Nimbus");
  });
});

// The shape of LinkedIn's "Save to PDF": the side column is read first.
const LINKEDIN = [
  "Contact",
  "asha.rao@example.com",
  "www.linkedin.com/in/asha-rao-1a2b3c (LinkedIn)",
  "Top Skills",
  "Kubernetes",
  "Go",
  "Observability",
  "Languages",
  "English",
  "Asha Rao",
  "Platform engineer at Acme",
  "Pune, India",
  "Summary",
  "I keep services running. Asha likes quiet pagers.",
  "Experience",
  "Acme",
  "Platform Engineer",
].join("\n");

describe("a LinkedIn PDF", () => {
  const text = profileEmbeddingText({ ...nothing, linkedinText: LINKEDIN });

  it("keeps the skills and the work", () => {
    expect(text).toContain("Top Skills\nKubernetes\nGo\nObservability\nSummary\nI keep services running.");
    expect(text).toContain("Platform Engineer");
  });

  it("drops the name, headline, place and contacts, with no name to go on", () => {
    for (const gone of ["Asha", "asha", "@", "linkedin.com", "Pune", "Platform engineer at Acme"]) {
      expect(text).not.toContain(gone);
    }
  });

  it("stops before the schools", () => {
    const withSchools = `${LINKEDIN}\nEducation\nSome University\nB.Tech`;
    expect(profileEmbeddingText({ ...nothing, linkedinText: withSchools })).toBe(text);
  });

  it("is not misled by page footers, on their own line or on a heading's", () => {
    const paged = `${LINKEDIN.replace("Summary", "Summary Page 1 of 2")}\nPage 2 of 2\nEducation Page 2 of 2\nSome University`;
    expect(profileEmbeddingText({ ...nothing, linkedinText: paged })).toBe(text);
  });

  it.each([
    ["glued, with a number, wrapped after /in/", "www.linkedin.com/in/\nasharao4521 (LinkedIn)"],
    ["wrapped after a hyphen", "www.linkedin.com/in/asha-\nrao-1a2b3c (LinkedIn)"],
  ])("finds the name line from an address %s", (_, address) => {
    const pdf = [
      "Contact", address, "Asha Rao", "Engineer", "Summary", "Rao built it.", "Experience", "Asha's team",
    ].join("\n");
    const sent = profileEmbeddingText({ ...nothing, linkedinText: pdf });
    expect(sent).toContain("built it.");
    expect(sent).not.toMatch(/asha|\bRao\b|linkedin\.com/i);
  });

  it("is only cleaned, not cut, when it has no such headings", () => {
    const plain = profileEmbeddingText({ ...nothing, linkedinText: "Built billing. Mail me@example.com" });
    expect(plain).toBe("LinkedIn export text:\nBuilt billing. Mail");
  });
});
