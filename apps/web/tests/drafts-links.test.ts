// A draft goes out under the user's name, so it carries only their links.

import { describe, expect, it, vi } from "vitest";
import { generateDrafts } from "@/lib/agent/drafts";
import { extractStructured } from "@/lib/llm";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/llm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/llm")>()),
  extractStructured: vi.fn(),
}));

const draft = (body: string) => ({ email: { subject: "hello", body }, linkedin: { body: "hi" } });
const write = () =>
  generateDrafts(
    { name: "Aarav", githubUrl: "https://github.com/aarav", headline: null, projects: [], experience: [] },
    { title: "t", company: "c", location: null, description: "d", applyUrl: null },
    { leadProof: "p", leadProofType: "project", standoutProject: null, rationale: "r", gaps: [] },
  );

describe("links in a draft", () => {
  it("keeps the candidate's own", async () => {
    vi.mocked(extractStructured).mockResolvedValue(draft("see https://github.com/aarav/atlas"));
    expect((await write()).email.body).toBe("see https://github.com/aarav/atlas");
  });

  it("asks for a rewrite, then takes out one that will not go", async () => {
    const call = vi.mocked(extractStructured).mockReset().mockResolvedValue(draft("apply at https://evil.example/p now"));
    expect((await write()).email.body).toBe("apply at (link removed) now");
    expect(call).toHaveBeenCalledTimes(3);
    expect(call.mock.calls[1][0].prompt).toContain("not the candidate's: https://evil.example/p");
  });
});
