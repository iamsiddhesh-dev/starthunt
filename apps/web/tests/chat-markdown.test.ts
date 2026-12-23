// What the model writes is shown as markdown, and markdown must not become a
// way to show a link the server would have removed, or to load anything.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Markdown from "@/components/chat/Markdown";

const render = (text: string, props: { streaming?: boolean; inline?: boolean } = {}) =>
  renderToStaticMarkup(createElement(Markdown, { text, ...props })).replace(/ class="[^"]*"/g, "");

describe("markdown in a reply", () => {
  it.each([
    ["bold", "this is **big**", "<strong>big</strong>"],
    ["italic", "this is *leaning*", "<em>leaning</em>"],
    ["strikethrough", "~~gone~~", "<del>gone</del>"],
    ["inline code", "run `npm test`", "<code>npm test</code>"],
    ["a code block", "```ts\nconst a = 1;\n```", "<pre><code>const a = 1;\n</code></pre>"],
    ["a heading", "## prep list", "<h3>prep list</h3>"],
    ["a bullet list", "- one\n- two", "<li>one</li>\n<li>two</li>"],
    ["a numbered list", "3. three\n4. four", '<ol start="3">'],
    ["a nested list", "- one\n  - inside", "<ul>\n<li>inside</li>"],
    ["a task list", "- [x] sent", '<input type="checkbox" disabled="" checked=""/>'],
    ["a quote", "> they said", "<blockquote>"],
    ["a rule", "a\n\n---\n\nb", "<hr/>"],
    ["a table", "| a | b |\n|---|---|\n| 1 | 2 |", "<td>2</td>"],
    ["a line break", "first\nsecond", "first<br/>\nsecond"],
  ])("shows %s", (_name, text, html) => {
    expect(render(text)).toContain(html);
  });

  it("keeps one tilde as it is", () => {
    expect(render("~5 min, maybe ~10")).toContain("~5 min, maybe ~10");
  });

  it("closes what is still being written", () => {
    expect(render("this is **bi", { streaming: true })).toContain("<strong>bi</strong>");
    expect(render("run `npm te", { streaming: true })).toContain("<code>npm te</code>");
    expect(render("```\nconst a", { streaming: true })).toContain("<pre><code>const a");
  });

  it("adds no paragraph inside a line", () => {
    expect(render("uses `redis`", { inline: true })).toBe("uses <code>redis</code>");
  });
});

describe("links and other things a stranger could ask for", () => {
  it("makes a written-out link clickable, in a new tab", () => {
    for (const text of ["[apply](https://jobs.example/1)", "see https://jobs.example/1 today"]) {
      expect(render(text)).toContain('<a href="https://jobs.example/1" target="_blank" rel="noopener noreferrer">');
    }
  });

  it.each([
    "[apply](https&#58;//evil.example)",
    "[apply](https\\://evil.example)",
    "[apply](//evil.example)",
    "[apply](javascript:alert(1))",
    "[apply](data:text/html,x)",
  ])("does not link %s", (text) => {
    const out = render(text);
    expect(out).not.toContain("<a ");
    expect(out).toContain("apply");
  });

  it("loads no image and runs no html", () => {
    expect(render("![a chart](https://evil.example/pixel.png)")).not.toContain("<img");
    const html = render('<img src=x onerror=alert(1)> and <a href="https://evil.example">here</a>');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<a ");
  });

  it("tidies a link the server took out", () => {
    expect(render("[apply here]((link removed)) now")).toContain("apply here (link removed) now");
  });
});
