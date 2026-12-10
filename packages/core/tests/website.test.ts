import { describe, expect, it } from "vitest";
import { normalizeWebsite, normalizeWebsiteSql } from "../src/website";

describe("normalizeWebsite", () => {
  it("gives one spelling to the forms production had for one site", () => {
    // Pairs found in the companies table before the unique index.
    expect(normalizeWebsite("http://www.meesho.com")).toBe("https://meesho.com");
    expect(normalizeWebsite("https://meesho.com")).toBe("https://meesho.com");
    expect(normalizeWebsite("https://conduit.ai/?utm_source=referral&utm_medium=organic")).toBe("https://conduit.ai");
    expect(normalizeWebsite("https://www.textsidekick.com/")).toBe("https://textsidekick.com");
  });

  it("adds https to a bare domain and trims whitespace and case", () => {
    expect(normalizeWebsite("  Example.COM  ")).toBe("https://example.com");
    expect(normalizeWebsite("www.example.com//")).toBe("https://example.com");
  });

  it("keeps the path, so profile pages on a shared site stay distinct", () => {
    expect(normalizeWebsite("https://www.linkedin.com/company/acme/")).toBe("https://linkedin.com/company/acme");
    expect(normalizeWebsite("https://github.com/acme#readme")).toBe("https://github.com/acme");
  });

  it("stays fast on a long run of slashes that does not end the string", () => {
    const input = `a${"/".repeat(50_000)}b${"/".repeat(50_000)}`;
    const t0 = performance.now();
    expect(normalizeWebsite(input)).toBe(`https://a${"/".repeat(50_000)}b`);
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it("returns null when there is no site", () => {
    expect(normalizeWebsite(null)).toBeNull();
    expect(normalizeWebsite(undefined)).toBeNull();
    expect(normalizeWebsite("   ")).toBeNull();
    expect(normalizeWebsite("https://")).toBeNull();
  });

  it("has a SQL twin that names the column it was given", () => {
    expect(normalizeWebsiteSql("website")).toContain("btrim(website,");
    expect(normalizeWebsiteSql('c."website"')).toContain('btrim(c."website",');
  });
});
