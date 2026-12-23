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
    expect(line).toContain("1. Backend Engineer @ Northwind (Bengaluru, hybrid, score 80, gaps: Kubernetes)");
    expect(line).toContain("2. Software Engineer @ Kitelane (Remote, India, remote, score 74, no gaps listed)");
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
    expect(judged("before")).toEqual(["work-interview#1", "which-first#1", "pay#1"]);
  });

  it("flags nothing after", () => {
    expect(judged("after")).toEqual([]);
  });
});
