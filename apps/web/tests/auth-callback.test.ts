// Where Google's answer sends people: always to the chat, with what happened.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/auth/callback/route";
import { mergeUsers } from "@/lib/account/merge";

const jar = new Map<string, string>();
const exchange = vi.fn();
let configured = true;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => (configured ? { auth: { exchangeCodeForSession: exchange } } : null),
}));
vi.mock("@/lib/user", () => ({
  UUID_RX: /^[0-9a-f-]{36}$/,
  getOrCreateUser: async () => "11111111-1111-1111-1111-111111111111",
  applyIdentityProfile: async () => {},
}));
vi.mock("@/lib/account/merge", () => ({ mergeUsers: vi.fn() }));
vi.mock("@/lib/report", () => ({ reportError: vi.fn() }));
vi.spyOn(console, "error").mockImplementation(() => {});
vi.spyOn(console, "log").mockImplementation(() => {});

const GUEST = "22222222-2222-2222-2222-222222222222";
const merge = vi.mocked(mergeUsers);

const go = async (query: string) => {
  const res = await GET(new Request(`https://site.test/auth/callback?${query}`));
  const to = new URL(res.headers.get("location")!);
  return to.pathname + to.search;
};

const merged = (keptAccountResume: boolean) => ({
  merged: true as const,
  movedRuns: 0,
  movedApplications: 0,
  movedConversations: 1,
  profileKept: "target" as const,
  keptAccountResume,
  filled: false,
});

beforeEach(() => {
  jar.clear();
  configured = true;
  exchange.mockReset().mockResolvedValue({ data: { user: { identities: [] } }, error: null });
  merge.mockReset();
});

describe("auth callback", () => {
  it.each([
    ["error=server_error&error_code=identity_already_exists", "identity_already_exists"],
    ["error=access_denied", "access_denied"],
    ["", "missing_code"],
  ])("sends %j to the chat as %s", async (query, error) => {
    expect(await go(query)).toBe(`/chat?auth_error=${error}`);
  });

  it("says so when the code cannot be exchanged or sign-in is not set up", async () => {
    exchange.mockResolvedValue({ data: {}, error: { message: "bad code" } });
    expect(await go("code=c")).toBe("/chat?auth_error=exchange_failed");
    configured = false;
    expect(await go("code=c")).toBe("/chat?auth_error=not_configured");
  });

  it("signs in with nothing to move", async () => {
    expect(await go("code=c")).toBe("/chat?signed_in=1");
    expect(merge).not.toHaveBeenCalled();
    expect(jar.get("sh_google_linked")).toBe("1");
  });

  it("moves a guest's chat, and says when the account's resume was kept", async () => {
    jar.set("sh_merge_from", GUEST);
    merge.mockResolvedValue(merged(true));
    expect(await go("code=c")).toBe("/chat?signed_in=1&resume=kept");
    expect(jar.has("sh_merge_from")).toBe(false);

    jar.set("sh_merge_from", GUEST);
    merge.mockResolvedValue(merged(false));
    expect(await go("code=c")).toBe("/chat?signed_in=1");
  });

  it("says when the guest's chat could not be moved", async () => {
    jar.set("sh_merge_from", GUEST);
    merge.mockRejectedValue(new Error("deadlock"));
    expect(await go("code=c")).toBe("/chat?signed_in=1&moved=0");
  });

  it("says nothing when there was no guest row left to move", async () => {
    jar.set("sh_merge_from", GUEST);
    merge.mockResolvedValue({ merged: false, reason: "source-missing" });
    expect(await go("code=c")).toBe("/chat?signed_in=1");
  });

  it("never leaves the site, whatever the address asks for", async () => {
    expect(await go("code=c&next=//evil.test/x")).toBe("/chat?signed_in=1");
  });
});
