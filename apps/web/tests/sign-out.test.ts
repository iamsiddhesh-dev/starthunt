// Signing out leaves no session cookie behind, even when the auth server is down.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/account/sign-out/route";

const jar = new Map<string, string>();
const signOut = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { signOut } }) }));
vi.mock("@/lib/report", () => ({ reportError: vi.fn() }));
vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  jar.clear();
  jar.set("sb-x-auth-token.0", "a");
  jar.set("sb-x-auth-token.1", "b");
  jar.set("sh_uid", "u");
  jar.set("sh_google_linked", "1");
  signOut.mockReset().mockResolvedValue({ error: null });
});

describe("sign out", () => {
  it("ends this browser's session only, and keeps the other cookies", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect([...jar.keys()]).toEqual(["sh_uid", "sh_google_linked"]);
  });

  it.each([
    ["answers with an error", () => signOut.mockResolvedValue({ error: new Error("500") })],
    ["cannot be reached", () => signOut.mockRejectedValue(new Error("fetch failed"))],
  ])("still signs this browser out when the auth server %s", async (_, arrange) => {
    arrange();
    expect((await POST()).status).toBe(200);
    expect([...jar.keys()]).toEqual(["sh_uid", "sh_google_linked"]);
  });
});
