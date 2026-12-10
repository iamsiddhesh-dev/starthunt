import { describe, expect, it } from "vitest";
import { topMatchesLine } from "@/lib/chat/top-matches";

const job = (title: string, company: string) => ({ title, company });

describe("topMatchesLine", () => {
  it("names the two best matches and counts them all", () => {
    const line = topMatchesLine([job("Backend Engineer ", "Acme"), job("SDE 1", "Globex"), job("Intern", "Initech")]);
    expect(line).toContain("3 roles");
    expect(line).toContain("Backend Engineer at Acme, then SDE 1 at Globex.");
    expect(line).not.toContain("Initech");
  });

  it("reads right for a single match", () => {
    expect(topMatchesLine([job("SDE 1", "Globex")])).toContain("1 role up there ☝️ — SDE 1 at Globex.");
  });
});
