// What How it works claims in numbers, held to where they come from.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OPEN_ROLES } from "@/lib/open-roles";

const read = (...path: string[]) => readFileSync(join(__dirname, "..", ...path), "utf8");
const page = read("components", "how", "HowItWorks.tsx").replace(/\s+/g, " ");
const quota = read("lib", "usage", "quota.ts");
const limit = (name: string) => Number(new RegExp(`envInt\\("${name}", (\\d+)\\)`).exec(quota)?.[1]);

describe("how it works", () => {
  it("shows a count of open roles that is in the log, with its date", () => {
    const log = read("..", "..", "docs", "NUMBERS.md");
    expect(log).toContain(OPEN_ROLES.count.toLocaleString("en-US"));
    expect(log).toContain("2026-12-24");
    expect(OPEN_ROLES.date).toBe("24 December 2026");
  });

  it("names the daily limits the app enforces", () => {
    expect(page).toContain(
      `you get ${limit("QUOTA_ANON_CHAT_TURNS")} messages and ${limit("QUOTA_ANON_SEARCHES")} search a day`,
    );
    expect(page).toContain(`for ${limit("QUOTA_CHAT_TURNS")} messages and ${limit("QUOTA_SEARCHES")} searches`);
  });
});
