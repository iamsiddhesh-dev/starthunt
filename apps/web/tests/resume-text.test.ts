// Line breaks have to survive PDF reading: where a line starts is how the
// candidate's name is told from a line that merely mentions one.

import { describe, expect, it, vi } from "vitest";
import { extractResumeText } from "@/lib/profile/resume";

vi.mock("@/lib/db", () => ({ db: {} }));

/** A one-page PDF with each string on its own line. */
function pdf(lines: string[]): Uint8Array {
  const text = lines.map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${line}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(body);
}

describe("reading a PDF resume", () => {
  it("keeps one line per line", async () => {
    const text = await extractResumeText(pdf(["Aarav Mehta", "Software Engineer", "Pune"]), "pdf");
    expect(text.split("\n").map((l) => l.trim())).toEqual(["Aarav Mehta", "Software Engineer", "Pune"]);
  });
});
