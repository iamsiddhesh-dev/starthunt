// What the chat model is told about the person and the cards, and how the saved
// runs of eval:grounding judge. With only names and titles it made up the rest.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EVAL_DIR } from "@/eval/golden";
import { CARDS, CASES, flags } from "@/eval/grounding/cases";
import { profileSnapshot } from "@/lib/chat/agent";
import { jobsLine } from "@/lib/chat/jobs-line";

vi.mock("@/lib/db", () => ({ db: {} }));

const row = {
  name: "Aarav",
  skills: ["TypeScript"],
  projects: [{ name: "Trailmap", description: "route planner", technologies: ["PostGIS"] }],
  resumeFacts: { experience: [{ title: "Engineer", company: "Ledgerly", summary: `built the ledger. ${"x".repeat(400)}` }] },
  resumePath: "r.pdf",
  github: null,
} as unknown as Parameters<typeof profileSnapshot>[0];

describe("what the model is told", () => {
  it("includes what they did, cut short", () => {
    const snapshot = profileSnapshot(row);
    if (!snapshot.hasProfile) throw new Error("no profile");
    expect(snapshot.projects[0]).toEqual({ name: "Trailmap", what: "route planner", tech: ["PostGIS"] });
    expect(snapshot.experience[0].role).toBe("Engineer at Ledgerly");
    expect(snapshot.experience[0].did).toContain("built the ledger.");
    expect(snapshot.experience[0].did?.length).toBeLessThanOrEqual(301);
  });

  it("says what each card says, and that this is all of it", () => {
    const line = jobsLine(CARDS);
    expect(line).toContain("1. Backend Engineer @ Northwind (Bengaluru, hybrid, score 80, gaps: Kubernetes). why: Payment APIs in Node.js");
    expect(line).toContain("2. Software Engineer @ Kitelane (Remote, India, remote, score 74, no gaps listed). why: Wants TypeScript and PostgreSQL");
    expect(line).toContain("this is all you know about them");
    expect(jobsLine([])).toBe("(showed 0 job cards)");
  });
});

describe("the saved runs", () => {
  const judged = (label: string) => {
    const run = JSON.parse(readFileSync(join(EVAL_DIR, "grounding", "runs", `${label}.json`), "utf8")) as {
      given: Record<string, string>;
      replies: Record<string, string>;
    };
    return Object.entries(run.replies)
      .filter(([key, reply]) => flags(CASES.find((c) => key.startsWith(`${c.id}#`))!, reply, run.given[key.split("#")[0]]).length)
      .map(([key]) => key);
  };

  it("flags the salary, the stack and the numbers that were made up before", () => {
    expect(judged("before")).toEqual(["work-interview#1", "which-first#1", "pay#1", "which-first#2"]);
  });

  // Found by reading, while the first version of the check flagged none of them:
  // a stack and a level no card names, a design not on the resume, and an offer
  // to open a page.
  it("flags what was still made up after that", () => {
    expect(judged("after")).toEqual(["which-first#1", "pay#1", "work-interview#2", "which-first#2"]);
  });

  it("leaves an honest answer alone", () => {
    const pay = CASES.find((c) => c.id === "pay")!;
    for (const reply of [
      "The card doesn\u2019t list pay. Open the apply link for the full post, paste it here and I\u2019ll read it with you.",
      "Want me to look for a fresh set?",
      "Kitelane first: it's remote, and the only one with no gaps listed.",
    ]) {
      expect(flags(pay, reply, "")).toEqual([]);
    }
  });
});
