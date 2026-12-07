/**
 * Files for `pnpm verify:ui` to open, one per viewer that loads code from
 * somewhere else — which is the part a unit test cannot see. Monaco comes
 * from jsdelivr, the PDF worker from unpkg, and the HTML preview renders in a
 * blob: iframe that inherits the page's own policy.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A one-page PDF, built here rather than committed as a binary.
 *
 * pdf.js can repair a broken cross-reference table, so a hand-written file
 * would probably still render — and would then be testing its own recovery
 * path rather than ours. The offsets are counted for that reason.
 */
function onePagePdf(): string {
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    "<</Length 46>>\nstream\nBT /F1 18 Tf 20 60 Td (Hello, verify) Tj ET\nendstream",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });

  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

/** Write the files and return the directory a terminal should start in. */
export function writeFixtures(dir: string): string {
  mkdirSync(dir, { recursive: true });

  writeFileSync(
    join(dir, "sample.ts"),
    `/** Opened by pnpm verify:ui to prove Monaco still loads. */
export function greet(name: string): string {
  return \`hello \${name}\`;
}
`,
  );

  writeFileSync(
    join(dir, "notes.md"),
    `# Notes

Markdown goes through DOMPurify, and the maths through KaTeX: $E = mc^2$.

- a list, so there is something to render
- and a [link](https://example.com)
`,
  );

  writeFileSync(
    join(dir, "page.html"),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Preview</title>
  </head>
  <body>
    <h1 id="preview-heading">Rendered in a sandboxed iframe</h1>
  </body>
</html>
`,
  );

  writeFileSync(join(dir, "doc.pdf"), onePagePdf(), "latin1");
  return dir;
}
