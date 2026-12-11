// Himalayas sends pubDate in Unix seconds. Read as milliseconds, 484 jobs were
// stored in January 1970.

import { describe, expect, it } from "vitest";
import { toPostedAt } from "../src/sources/himalayas";

describe("toPostedAt", () => {
  it("reads a Unix-seconds number as seconds", () => {
    expect(toPostedAt(1784864401)?.toISOString()).toBe("2026-07-24T03:40:01.000Z");
  });

  it("reads a numeric string the same way", () => {
    expect(toPostedAt("1784864401")?.toISOString()).toBe("2026-07-24T03:40:01.000Z");
  });

  it("still accepts milliseconds and ISO dates", () => {
    expect(toPostedAt(1784864401000)?.toISOString()).toBe("2026-07-24T03:40:01.000Z");
    expect(toPostedAt("2026-07-24T03:40:01Z")?.toISOString()).toBe("2026-07-24T03:40:01.000Z");
  });

  it("returns null for a missing or unreadable date", () => {
    expect(toPostedAt(undefined)).toBeNull();
    expect(toPostedAt("")).toBeNull();
    expect(toPostedAt("not a date")).toBeNull();
  });
});
