import { describe, expect, it } from "vitest";
import { profileEmbeddingText } from "../src";

describe("profileEmbeddingText", () => {
  it("writes the sections in the order the stored profile vectors were made from", () => {
    const text = profileEmbeddingText({
      name: "A",
      skills: ["Go", "SQL"],
      projects: [{ name: "p", description: "d", technologies: ["Go"] }],
      experience: [
        { title: "Engineer", company: "Acme", duration: "1y", summary: "built it" },
        { title: "Intern", company: "Beta", duration: null, summary: "helped" },
      ],
      linkedinText: "li",
      portfolioUrl: "https://a.example",
    });
    expect(text).toBe(
      [
        "Name: A",
        "Skills: Go, SQL",
        "Projects:\n- p: d (Go)",
        "Experience: Engineer at Acme (1y) — built it",
        "Experience: Intern at Beta — helped",
        "LinkedIn export text:\nli",
        "Portfolio: https://a.example",
      ].join("\n\n"),
    );
  });

  it("is never empty", () => {
    expect(profileEmbeddingText({ name: null, skills: [], projects: [], experience: [] })).toBe("empty profile");
  });
});
