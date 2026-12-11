import { describe, expect, it } from "vitest";
import { dedupeKey } from "../src/dedupe";

describe("dedupeKey", () => {
  it("ignores case, punctuation and the legal form of the company", () => {
    expect(dedupeKey("Acme, Inc.", "Software Engineer - Backend")).toBe("acme|software engineer backend");
    expect(dedupeKey("ACME Pvt Ltd", "software engineer (backend)")).toBe("acme|software engineer backend");
  });

  it("keeps words that tell two roles apart", () => {
    expect(dedupeKey("Acme", "C++ Engineer")).not.toBe(dedupeKey("Acme", "C# Engineer"));
    expect(dedupeKey("Acme", "Engineer II")).not.toBe(dedupeKey("Acme", "Engineer"));
  });

  it("reads accented letters as plain ones", () => {
    expect(dedupeKey("Zürich Labs", "Developer")).toBe("zurich labs|developer");
  });

  it("strips legal words only from the end, and never the whole name", () => {
    expect(dedupeKey("Co Star", "Developer")).toBe("co star|developer");
    expect(dedupeKey("Limited", "Developer")).toBe("limited|developer");
  });

  it("is null without a company or a title", () => {
    expect(dedupeKey("", "Developer")).toBeNull();
    expect(dedupeKey("Acme", " - ")).toBeNull();
  });
});
