// Two-column "paper" page WITH a page-spanning caption in the middle: the layout that defeated gutter detection on a real paper.
import { PDFDocument, StandardFonts } from "pdf-lib";
import { writeFileSync } from "node:fs";
const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.TimesRoman); const b = await d.embedFont(StandardFonts.TimesRomanBold);
const p = d.addPage([595, 842]);
p.drawText("A Study of Widget Pre-training", { x: 150, y: 790, size: 18, font: b });
const L1 = ["We pre-train on two corpora: the WidgetCorpus", "(800M words) and the English Archive (2,500M", "words). The vocabulary has 30,000 pieces and", "we mask 15% of the tokens in every sequence.", "Training used a batch size of 256 sequences.", "Models were trained for 1,000,000 steps."];
const R1 = ["The base model has 12 layers, a hidden size of", "768 and 12 attention heads for 110M parameters.", "The large model has 24 layers, a hidden size of", "1024 and 16 attention heads for 340M parameters.", "Fine-tuning used 3 epochs and a learning rate", "of 5e-5 with a batch size of 32 on every task."];
L1.forEach((t, i) => p.drawText(t, { x: 72, y: 740 - i * 14, size: 10.5, font: f }));
R1.forEach((t, i) => p.drawText(t, { x: 310, y: 740 - i * 14, size: 10.5, font: f }));
p.drawText("Figure 1: Overall pre-training and fine-tuning procedures. Apart from output layers the same architectures are used in both stages.", { x: 72, y: 630, size: 9.5, font: f });
const L2 = ["Pre-training data. The long documents matter:", "document-level corpora give better contiguous", "sequences than shuffled sentence-level corpora."];
const R2 = ["Fine-tuning is inexpensive. All results in this", "paper can be replicated in at most one hour on a", "single Cloud TPU, or a few hours on a GPU."];
L2.forEach((t, i) => p.drawText(t, { x: 72, y: 600 - i * 14, size: 10.5, font: f }));
R2.forEach((t, i) => p.drawText(t, { x: 310, y: 600 - i * 14, size: 10.5, font: f }));
writeFileSync(new URL("../../../../fixtures/paper.pdf", import.meta.url), await d.save()); console.log("wrote fixtures/paper.pdf");
