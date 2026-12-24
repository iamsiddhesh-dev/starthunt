import { describe, expect, it } from "vitest";
import {
  homeOf,
  ineligibleReason,
  languagesIn,
  regionsOf,
  requiredLanguage,
  workLabel,
  workModeOf,
  type Seeker,
} from "../src";

const job = (location: string | null, description: string | null = null) => ({ location, description });
const pune: Seeker = { location: "Pune, India", languages: [], searchPref: "local" };

describe("workModeOf", () => {
  it("reads office days as hybrid or on-site", () => {
    expect(workModeOf(job("Foster City, CA", "We work in office Monday, Wednesday and Friday. This is a hybrid role."))).toBe("hybrid");
    expect(workModeOf(job("Los Angeles", "Expected to work from the office at least three (3) days per week."))).toBe("hybrid");
    expect(workModeOf(job("SF", "This is in-office 5 days a week in the office."))).toBe("onsite");
    expect(workModeOf(job("SF", "NO REMOTE/HYBRID PLEASE"))).toBe("onsite");
  });

  it("trusts a remote location over an office option in the text", () => {
    expect(workModeOf(job("Remote, US", "Remote, or hybrid work from our New York office."))).toBe("remote");
    expect(workModeOf(job("Remote", "In-person 5 days a week in our NY office, or remote with a track record."))).toBe("remote");
    expect(workModeOf(job("Hybrid - London"))).toBe("hybrid");
  });

  it("says unknown when the posting does not say", () => {
    expect(workModeOf(job("San Francisco", "We run hybrid cloud infrastructure."))).toBe("unknown");
    expect(workModeOf(job(null))).toBe("unknown");
    expect(workModeOf(job("Berlin", "This is a fully remote position."))).toBe("remote");
  });
});

describe("workLabel", () => {
  it("prefers the posting's words to the board's flag", () => {
    expect(workLabel({ ...job("SF", "This is a hybrid role."), isRemote: true })).toBe("hybrid");
    expect(workLabel({ ...job("SF", "On-site only."), isRemote: true })).toBe("on-site");
    expect(workLabel({ ...job("SF"), isRemote: true })).toBe("listed as remote");
    expect(workLabel({ ...job("SF"), isRemote: false })).toBeNull();
  });
});

describe("requiredLanguage", () => {
  it("finds a stated requirement", () => {
    expect(requiredLanguage("You are fluent in German and English.")).toBe("german");
    expect(requiredLanguage("Business-level Japanese. French (C1).")).toBe("japanese");
    expect(requiredLanguage("French skills are required.")).toBe("french");
  });

  it("takes a posting written in Japanese as requiring it", () => {
    expect(requiredLanguage("これはソフトウェアエンジニアの募集です。ご応募をお待ちしています。")).toBe("japanese");
  });

  it("ignores a nice-to-have and a mere mention", () => {
    expect(requiredLanguage("Fluent German is a plus.")).toBeNull();
    expect(requiredLanguage("Our customers are in Germany and speak German.")).toBeNull();
    expect(requiredLanguage(null)).toBeNull();
  });

  it("reads the languages a resume names", () => {
    expect(languagesIn("Languages: English, German (B2)")).toEqual(["german"]);
    expect(languagesIn(null)).toEqual([]);
  });
});

describe("ineligibleReason", () => {
  it("drops an office job in another region unless they will relocate", () => {
    const hybrid = job("Foster City, CA", "In office 3 days a week.");
    expect(ineligibleReason(hybrid, pune)).toBe("office");
    // Someone who asked for remote only is not offered office days at home either.
    expect(ineligibleReason(job("Pune", "In office 3 days a week."), { ...pune, searchPref: "remote" })).toBe("office");
    expect(ineligibleReason(hybrid, { ...pune, searchPref: "anywhere" })).toBeNull();
    expect(ineligibleReason(job("Bengaluru", "In office 3 days a week."), pune)).toBeNull();
  });

  it("drops a remote job limited to another region", () => {
    expect(ineligibleReason(job("Remote, US"), pune)).toBe("region");
    expect(ineligibleReason(job("Remote", "Applications are limited to individuals residing in the US."), pune)).toBe("region");
    expect(ineligibleReason(job("Remote (US)"), { ...pune, location: "Austin, TX", searchPref: "anywhere" })).toBeNull();
  });

  it("keeps a job that does not rule them out", () => {
    for (const place of ["Remote", "Remote (Anywhere in the world)", "San Francisco, New York, or Remote", "Europe / Remote / Full-time", "India, US"]) {
      expect(ineligibleReason(job(place), pune)).toBeNull();
    }
    expect(ineligibleReason(job("Remote, US"), { ...pune, location: null })).toBeNull();
  });

  it("drops a language they do not speak, wherever they are", () => {
    const german = job("Remote", "Fluent in German required.");
    expect(ineligibleReason(german, { ...pune, location: null })).toBe("language");
    expect(ineligibleReason(german, { ...pune, languages: ["german"] })).toBeNull();
  });

  // Postings are other people's text: no input may stall a search.
  it("stays fast on a posting padded to be slow", () => {
    const pads = [" ", "\n", "1 ", "or ", "fluent ", "office ", "(1)"].map((p) => p.repeat(20_000));
    const started = Date.now();
    for (const pad of pads) {
      // A remote location is read for its limit, an unmarked one sends the description to every pattern.
      for (const place of ["Remote", "Austin, TX", ""]) ineligibleReason(job(`${place}${pad}x`, `We${pad}x`), pune);
    }
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("places a location in a region", () => {
    expect(regionsOf("Bengaluru")).toEqual(["india"]);
    expect(regionsOf("Austin, Texas, USA")).toEqual(["us"]);
    expect(regionsOf("Lisbon, Portugal")).toEqual(["europe"]);
    expect(regionsOf("NYC Office")).toEqual(["us"]);
    expect(regionsOf("Singapore")).toEqual(["elsewhere"]);
    expect(regionsOf("APAC")).toEqual([]);
    expect(regionsOf("Iasi Office")).toEqual(["europe"]);
    expect(regionsOf(null)).toEqual([]);
  });

  it.each([
    ["Nashik, Maharashtra", ["india"]],
    ["Kochi", ["india"]],
    ["Bengaluru, IN", ["india"]],
    ["San Juan, Puerto Rico", ["us"]],
    ["Indianapolis, Indiana", ["us"]],
    ["Ann Arbor, MI - Hybrid", ["us"]],
    ["Remote - Americas", ["us"]],
    ["Munich Office", ["europe"]],
    ["Sydney", ["elsewhere"]],
    // Nothing here names a region.
    ["Remote, Global", []],
    ["Remote, or hybrid", []],
    ["Goal HQ", []],
  ])("places %j", (place, regions) => {
    expect(regionsOf(place)).toEqual(regions);
  });

  it("reads a home from an Indian mobile number when the resume names no place", () => {
    expect(homeOf("Austin, TX", "+91 98765 43210")).toBe("Austin, TX");
    for (const phone of ["+91 98765 43210", "+91-98765-43210", "(+91) 9876543210", "919876543210"]) {
      expect(homeOf(null, phone)).toBe("India");
    }
    for (const phone of ["+1 919 555 0100", "9876543210", "", null]) expect(homeOf(" ", phone)).toBeNull();
  });
});
