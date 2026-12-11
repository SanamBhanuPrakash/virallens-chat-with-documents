// A page whose "text" was converted to vector outlines (no text layer, no single big image): the kind of PDF slide/print/design exports produce.
// Also a genuinely blank page, which must NOT be sent to OCR.
import { PDFDocument } from "pdf-lib";
import { writeFileSync } from "node:fs";
const d = await PDFDocument.create();
const p = d.addPage([842, 595]);
for (let i = 0; i < 70; i++) p.drawSvgPath(`M ${40 + (i % 14) * 55} ${40 + Math.floor(i / 14) * 60} l 30 0 l 0 -22 l -30 0 z`, { x: 0, y: 595 });
d.addPage([842, 595]);   // blank
writeFileSync(new URL("../../../../fixtures/outlined.pdf", import.meta.url), await d.save()); console.log("wrote fixtures/outlined.pdf");
