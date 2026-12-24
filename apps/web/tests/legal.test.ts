// The privacy page is a promise, so what it says about time is held to the code,
// and its words to the same style as the rest of the product.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PRIVACY, TERMS, type LegalDoc } from "@/lib/legal";
import { CACHE_TTL_MS } from "@/lib/llm/cache";

vi.mock("@/lib/db", () => ({ db: {} }));

const lines = (doc: LegalDoc) => [
  doc.lead,
  ...doc.points,
  ...doc.sections.flatMap(([title, blocks]) => [
    title,
    ...blocks.flatMap((b) => (typeof b === "string" ? [b] : "ul" in b ? b.ul : b.dl.flat())),
  ]),
];

const retention = (script: string) =>
  Number(/RETENTION_DAYS \?\? (\d+)/.exec(readFileSync(join(__dirname, "..", "scripts", script), "utf8"))?.[1]);

const said = lines(PRIVACY).join(" ");

describe("privacy page", () => {
  it.each([PRIVACY, TERMS])("$title is written in sentence case, with no em dashes", (doc) => {
    for (const line of lines(doc)) {
      expect(line).toMatch(/^[A-Z0-9"]|^startHunt/);
      expect(line.replace(/startHunt/g, "StartHunt")).not.toMatch(/[.?!] [a-z]/);
      expect(line).not.toContain("\u2014");
    }
  });

  it("names the number of days a past chat is kept", () => {
    expect(said).toContain("about 30 days");
    expect(retention("sweep-conversations.ts")).toBe(30);
  });

  it("names the number of days saved answers and counts are kept", () => {
    expect(said).toContain("within about 90 days");
    expect(Math.max(...Object.values(CACHE_TTL_MS))).toBe(90 * 24 * 60 * 60 * 1000);
    expect(retention("sweep-usage-counters.ts")).toBe(90);
  });
});
