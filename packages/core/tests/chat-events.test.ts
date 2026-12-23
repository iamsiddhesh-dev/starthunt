import { describe, expect, it } from "vitest";
import { withoutEmDashes } from "../src/chat";
import { createReleaser } from "../src/chat-events";
import { stripStrangeLinks } from "../src/untrusted";

const clean = (text: string) => stripStrangeLinks(text, ["https://ok.example/me"]);

function stream(fragments: string[]) {
  const releaser = createReleaser(clean);
  const shown = fragments.map((f) => releaser.push(f));
  shown.push(releaser.flush());
  return { shown, all: shown.join("") };
}

const REPLY =
  "  two roles fit.\n\napply at https://evil.example/apply today, or mail hr@evil.example. yours: https://ok.example/me/cv  ";

describe("releasing a reply as it is written", () => {
  it.each([1, 2, 3, 7, 20, 500])("shows the same text as cleaning it whole, in pieces of %i", (size) => {
    const pieces = REPLY.match(new RegExp(`[\\s\\S]{1,${size}}`, "g"))!;
    expect(stream(pieces).all).toBe(clean(REPLY.trim()));
  });

  it("never shows part of a link it is going to remove", () => {
    const { shown } = stream([..."see https://evil.example/apply now "]);
    let soFar = "";
    for (const piece of shown) {
      soFar += piece;
      expect(soFar).not.toContain("evil");
      expect(soFar).not.toContain("http");
    }
  });

  it("holds the word being written back", () => {
    const releaser = createReleaser((t) => t);
    expect(releaser.push("hel")).toBe("");
    expect(releaser.push("lo wor")).toBe("hello");
    expect(releaser.push("ld")).toBe("");
    expect(releaser.flush()).toBe(" world");
  });

  it("starts again after a reset", () => {
    const releaser = createReleaser((t) => t);
    releaser.push("let me look ");
    releaser.reset();
    expect(releaser.sent).toBe("");
    expect(releaser.push("found it ")).toBe("found it");
  });
});

describe("releasing a reply that has a dash in it", () => {
  const reply = "rough week \u2014 let's fix it \u2014 pick one role\u2014today.";

  it.each([1, 3, 8])("ends the same as cleaning it whole, in pieces of %i", (size) => {
    const releaser = createReleaser(withoutEmDashes);
    let shown = (reply.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) ?? []).map((p) => releaser.push(p)).join("");
    shown += releaser.flush();
    expect(shown).toBe(withoutEmDashes(reply));
    expect(shown).not.toContain("\u2014");
  });
});
