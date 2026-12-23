// The product writes no em dashes: not in its own lines, and not in the persona
// the chat model imitates. Model writing is cleaned as it is shown.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withoutEmDashes } from "@starthunt/core";
import { describe, expect, it } from "vitest";
import { safeReply } from "@/lib/chat/guards";
import { GETTING_STARTED, QUESTIONS, SYSTEM_PROMPT, TOOL_NOTES } from "@starthunt/llm/prompts";

const sources = ["app", "components", "lib"].flatMap((dir) =>
  readdirSync(join(__dirname, "..", dir), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => join(dir, f)),
);

/** The code without its comments, which may write as they like. */
const code = (file: string) =>
  readFileSync(join(__dirname, "..", file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "");

describe("no em dashes", () => {
  it("in any text the app writes", () => {
    expect(sources.filter((f) => /\u2014|&mdash;|\\u2014/.test(code(f)))).toEqual([]);
  });

  it("in the persona the model imitates", () => {
    const persona = [SYSTEM_PROMPT, GETTING_STARTED, QUESTIONS, ...Object.values(TOOL_NOTES)].join("\n");
    expect(persona).not.toContain("\u2014");
  });

  it.each([
    ["rough week \u2014 let's fix it", "rough week, let's fix it"],
    ["your stack\u2014node and react\u2014is solid", "your stack, node and react, is solid"],
    ["prep \u2013 do this first", "prep, do this first"],
    ["one thing: \u2014 ship it", "one thing: ship it"],
    ["not sure \u2014", "not sure"],
    ["\u2014 Aarav", "- Aarav"],
    ["12\u201318 LPA, full\u2011stack", "12\u201318 LPA, full\u2011stack"],
  ])("cleans %j", (written, shown) => {
    expect(withoutEmDashes(written)).toBe(shown);
  });

  it("from a reply before it is shown", () => {
    expect(safeReply("sahi hai \u2014 chal")).toBe("sahi hai, chal");
  });
});
