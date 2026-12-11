import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchHarvest, type Env } from "../src/index";

afterEach(() => vi.unstubAllGlobals());

const env: Env = { GITHUB_TOKEN: "t", REPO: "o/r", WORKFLOW: "harvest.yml", REF: "main", HEARTBEAT_URL: "https://hb.test/x/" };

describe("dispatchHarvest", () => {
  it("starts the workflow on the configured branch", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await dispatchHarvest(env);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.github.com/repos/o/r/actions/workflows/harvest.yml/dispatches");
    expect(init?.body).toBe('{"ref":"main"}');
  });

  it("fails the heartbeat and throws when GitHub refuses", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (url) => new Response("Bad credentials", { status: String(url).includes("github") ? 401 : 200 }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(dispatchHarvest(env)).rejects.toThrow("401");
    expect(String(fetch.mock.calls[1][0])).toBe("https://hb.test/x/fail");
  });
});
