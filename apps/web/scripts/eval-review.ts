// A page for checking the golden set by hand.
//
//   pnpm --filter web eval:review
//
// Writes eval/review.html (not committed): each candidate, every pooled job with
// its full description, and the grade with its reason, both editable. Open the
// file in a browser, change what is wrong, then press Export and save the
// download over eval/golden/labels.json. Edits survive a reload.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EVAL_DIR, loadLabels, loadPools, loadProfiles } from "../eval/golden";

/** A posting's HTML as readable plain text. */
function readable(html: string | null): string {
  if (!html) return "(this posting has no description)";
  const decode = (s: string) =>
    s
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
      .replace(/&amp;/g, "&");
  // Some sources store the HTML itself entity-encoded, so decode before and after.
  return decode(
    decode(html)
      .replace(/<li[^<>]*>/gi, "\n• ")
      .replace(/<\/(p|h[1-6]|ul|ol|div)>|<br[^<>]*>/gi, "\n")
      .replace(/<[^<>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

// Postings that are not in English, summed up for the reader. The matcher and the
// eval still read the original.
const english = JSON.parse(readFileSync(join(EVAL_DIR, "golden", "english.json"), "utf8")) as Record<
  string,
  { title: string; summary: string[] }
>;

// Remote, hybrid or on-site as the posting itself says it. The job boards' remote
// flag is not enough: it is often true for hybrid roles.
const workMode = JSON.parse(readFileSync(join(EVAL_DIR, "golden", "workmode.json"), "utf8")) as Record<
  string,
  { mode: "Remote" | "Hybrid" | "On-site" | "Not stated"; detail: string }
>;

const labels = new Map(loadLabels().map((l) => [`${l.profileId} ${l.jobId}`, l]));
const pools = loadPools();
const data = loadProfiles().map((p) => ({
  id: p.id,
  search: p.search,
  facts: p.resumeFacts,
  jobs: pools
    .find((x) => x.profileId === p.id)!
    .jobs.map((j) => ({
      jobId: j.jobId,
      title: j.title,
      company: j.companyName,
      location: j.location ?? "no location",
      work: workMode[j.jobId] ?? { mode: "Not stated", detail: "" },
      text: readable(j.description),
      english: english[j.jobId] ?? null,
      url: j.applyUrl,
      grade: labels.get(`${p.id} ${j.jobId}`)?.grade ?? 0,
      note: labels.get(`${p.id} ${j.jobId}`)?.note ?? "",
    })),
}));

// "<" is escaped so no posting can close the script tag.
const json = JSON.stringify(data).replace(/</g, "\\u003c");

const page = `<!doctype html>
<meta charset="utf-8">
<title>Golden set review</title>
<style>
  body { font: 15px/1.45 system-ui, sans-serif; max-width: 900px; margin: 0 auto; padding: 0 16px 80px; }
  header { position: sticky; top: 0; background: #fff; padding: 10px 0; border-bottom: 1px solid #ccc; }
  header button { margin: 0 4px 4px 0; padding: 6px 10px; }
  header button[aria-current="true"] { font-weight: 700; }
  article { border: 1px solid #ccc; border-radius: 8px; padding: 12px; margin: 14px 0; }
  article.changed { border-color: #b45309; border-width: 2px; }
  h3 { margin: 0 0 4px; font-size: 16px; }
  pre { white-space: pre-wrap; font: inherit; max-height: 260px; overflow: auto; background: #f6f6f6; padding: 10px; border-radius: 6px; }
  input.note { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 5px; }
  select { padding: 4px; }
  .english { background: #eef6ff; padding: 8px 10px; border-radius: 6px; margin: 8px 0; }
  .english p { margin: 6px 0 0; }
</style>
<header><div id="tabs"></div><button id="export">Export labels.json</button> <span id="count"></span></header>
<main></main>
<script>
const data = ${json};
const GRADES = ["0 - no", "1 - long shot", "2 - worth applying", "3 - would apply today"];
const KEY = "golden-set-review";
const edits = JSON.parse(localStorage.getItem(KEY) || "{}");
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const current = (p, j) => edits[p.id + " " + j.jobId] || { grade: j.grade, note: j.note };
const changed = (p, j) => current(p, j).grade !== j.grade;
let shown = 0;

function count() {
  const n = data.reduce((s, p) => s + p.jobs.filter((j) => changed(p, j)).length, 0);
  const p = data[shown];
  const relevant = p.jobs.filter((j) => current(p, j).grade >= 2).length;
  document.getElementById("count").textContent =
    relevant + " of " + p.jobs.length + " relevant here; " + n + " grade(s) changed in total";
}

function render() {
  const p = data[shown];
  document.getElementById("tabs").replaceChildren(
    ...data.map((x, i) => {
      const b = el("button", { textContent: x.id, onclick: () => { shown = i; render(); scrollTo(0, 0); } });
      b.setAttribute("aria-current", i === shown);
      return b;
    }),
  );
  const f = p.facts;
  const who = el("article", {},
    el("h3", { textContent: f.name + " · " + f.location + " · " + f.yearsOfExperience + " years" + (f.isCurrentStudent ? " · student" : "") }),
    el("div", { textContent: "Searching: " + p.search.roleFocus + ", " + p.search.locationPref }),
    el("div", { textContent: "Skills: " + f.skills.join(", ") }),
    ...f.experience.map((e) => el("div", { textContent: e.title + " at " + e.company + " (" + e.duration + "): " + e.summary })),
    ...f.projects.map((e) => el("div", { textContent: "Project " + e.name + ": " + e.description })),
    ...f.education.map((e) => el("div", { textContent: e.degree + ", " + e.institution + " (" + e.graduationYear + ")" })),
  );
  document.querySelector("main").replaceChildren(who, ...p.jobs.map((j, i) => {
    const card = el("article", { className: changed(p, j) ? "changed" : "" });
    const save = (patch) => {
      edits[p.id + " " + j.jobId] = { ...current(p, j), ...patch };
      localStorage.setItem(KEY, JSON.stringify(edits));
      card.className = changed(p, j) ? "changed" : "";
      count();
    };
    const select = el("select", { onchange: (e) => save({ grade: Number(e.target.value) }) },
      ...GRADES.map((g, n) => el("option", { value: n, textContent: g })));
    select.value = current(p, j).grade;
    card.append(
      el("h3", { textContent: (i + 1) + ". " + j.title + " @ " + j.company }),
      el("div", {},
        el("strong", { textContent: j.work.mode }),
        document.createTextNode(" (" + j.work.detail + ") · " + j.location)),
      ...(j.url && /^https?:/.test(j.url) ? [el("a", { href: j.url, target: "_blank", rel: "noreferrer", textContent: "apply page" })] : []),
      ...(j.english
        ? [
            el("div", { className: "english" },
              el("strong", { textContent: "In English: " + j.english.title }),
              ...j.english.summary.map((line) => el("p", { textContent: line }))),
            el("details", {}, el("summary", { textContent: "Original posting (Japanese)" }), el("pre", { textContent: j.text })),
          ]
        : [el("pre", { textContent: j.text })]),
      select,
      el("input", { className: "note", value: current(p, j).note, onchange: (e) => save({ note: e.target.value }) }),
    );
    return card;
  }));
  count();
}

document.getElementById("export").onclick = () => {
  const out = data.flatMap((p) => p.jobs.map((j) => ({ profileId: p.id, jobId: j.jobId, ...current(p, j) })));
  const blob = new Blob([JSON.stringify(out, null, 2) + "\\n"], { type: "application/json" });
  el("a", { href: URL.createObjectURL(blob), download: "labels.json" }).click();
};
render();
</script>
`;

const out = join(EVAL_DIR, "review.html");
writeFileSync(out, page);
console.log(`wrote ${out}`);
