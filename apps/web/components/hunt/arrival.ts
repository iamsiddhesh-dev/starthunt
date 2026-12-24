// What the address says just happened, on the way back from Google or out of an
// account. The line above the chat says it once, and the address is cleaned.

export type Arrival = "signed-in" | "resume-kept" | "not-moved" | "cancelled" | "failed" | "signed-out";

const PARAMS = ["signed_in", "signed_out", "resume", "moved", "auth_error"];

export function readArrival(search: string): Arrival | null {
  const params = new URLSearchParams(search);
  const error = params.get("auth_error");
  // Nothing to say: GoogleAuthRetry is going back to Google.
  if (error === "identity_already_exists") return null;
  if (error === "access_denied") return "cancelled";
  if (error !== null) return "failed";
  if (params.get("signed_out") === "1") return "signed-out";
  if (params.get("signed_in") !== "1") return null;
  if (params.get("moved") === "0") return "not-moved";
  return params.get("resume") === "kept" ? "resume-kept" : "signed-in";
}

/** The query without the above, with its "?" when anything is left. */
export function withoutArrival(search: string): string {
  const params = new URLSearchParams(search);
  for (const name of PARAMS) params.delete(name);
  const left = params.toString();
  return left ? `?${left}` : "";
}

/** A line is only true for the right person: anyone can type these addresses. */
export function fits(arrival: Arrival, signedIn: boolean): boolean {
  const wantsAccount = arrival === "signed-in" || arrival === "resume-kept" || arrival === "not-moved";
  return wantsAccount === signedIn;
}
