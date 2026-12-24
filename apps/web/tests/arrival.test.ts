// What the chat says on the way back from Google or out of an account.

import { describe, expect, it } from "vitest";
import { fits, readArrival, withoutArrival } from "@/components/hunt/arrival";

describe("arrival", () => {
  it.each([
    ["?signed_in=1", "signed-in"],
    ["?signed_in=1&resume=kept", "resume-kept"],
    ["?signed_in=1&moved=0", "not-moved"],
    ["?signed_out=1", "signed-out"],
    ["?auth_error=access_denied", "cancelled"],
    ["?auth_error=missing_code", "failed"],
    ["?auth_error=exchange_failed", "failed"],
    ["?auth_error=not_configured", "failed"],
    ["?auth_error=server_error", "failed"],
  ])("reads %s as %s", (search, expected) => {
    expect(readArrival(search)).toBe(expected);
  });

  it.each(["", "?resume=kept", "?auth_error=identity_already_exists", "?utm_source=x"])("says nothing for %j", (search) => {
    expect(readArrival(search)).toBeNull();
  });

  it("takes its own words out of the address and keeps the rest", () => {
    expect(withoutArrival("?signed_in=1&resume=kept")).toBe("");
    expect(withoutArrival("?auth_error=access_denied&utm_source=x")).toBe("?utm_source=x");
  });

  it("shows a line only to the person it is true for", () => {
    expect(fits("signed-in", true)).toBe(true);
    expect(fits("signed-in", false)).toBe(false);
    expect(fits("signed-out", false)).toBe(true);
    expect(fits("signed-out", true)).toBe(false);
  });
});
