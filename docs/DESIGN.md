# Current design: Focus Soft

Chosen by the owner from seven prototypes (`design-lab/v5/focus-soft.html`). The app's styles are that prototype's own CSS (`apps/web/src/app/focus.css`), so class names are the contract between screens. Plum accent on blush and lilac greys, floating layers, large radii and controls, Plus Jakarta Sans with Atkinson Hyperlegible Next for reading, light and dark. One screen holds navigation, the conversation, and one right-hand panel (source page, why this answer, or a document inspector). Motion is transform and opacity only and respects reduced motion.

The notes below describe the earlier "reading room" design and are kept as history.

---

# Design rationale

**Subject:** people checking an answer against a source. So the interface is built around one act: *looking at the page*.

**Identity.** The product is a reading room. Warm paper stock with a fixed, non-interactive grain layer; a dark green-black "desk" where evidence is shown; one marker-pen yellow, used **only** for evidence (the highlight, the citation marker, the reading bars). Everything else is flat and quiet. A dark "lamplight" theme with a persisted toggle uses the same tokens.

**Type.** Bricolage Grotesque (variable width and optical size) for display, set narrow and heavy so questions read like headlines; Onest for UI and body, tabular numerals for figures; Caveat only for margin notes in empty states and the landing page ("the exact line", "no source, no answer"), never for controls.

**Signature moments (each tied to what the system really did):**
- *Landing hero:* a sheet of paper with a loupe that travels to the exact clause an answer used while the highlighter paints across it; the third example shows an honest refusal with an ink stamp. Labelled as an illustration.
- *Reading bars:* while the server searches, three lines are "read" by a marker.
- *Verification sweep:* after the faded draft streams, a marker passes over each sentence, the text sets, and the numbered markers pop in.
- *Lens:* a magnified crop of exactly the cited region on the evidence desk, beside the full page with the line painted in.
- *Real thumbnails and progress:* page-1 thumbnails rendered by the worker; stage and counts from the job, not a fake spinner.
- *Margin rule:* the conversation reads as Q&A on ruled paper: the question is a headline, the answer is the body.

**Motion rules.** Custom easing (`cubic-bezier(.32,.72,0,1)`) and springs for panels, lists, toasts and the palette; only `transform` and `opacity` animate; every animation is a response to an action or to a real state change; `prefers-reduced-motion` removes them. No blur on scrolling content.

**Responsive.** Phone: one pane at a time with a bottom bar (library, ask, evidence). Tablet: library-or-chat beside the evidence desk. Desktop: three panes. Verified at 1440, 820 and 390 px in light and dark.

**Accessibility.** Skip link, visible focus rings, native `<dialog>` (focus trap, Esc), live regions for streaming and progress, text alternatives for the page canvases, keyboard shortcuts (`/` focus, `Ctrl/⌘ K` palette, arrows to turn evidence pages, Esc to close). Not yet audited with axe or a screen reader.

**Not used on purpose:** purple gradients, glow, glassmorphism, decorative orbs, identical rounded cards, uppercase eyebrow labels, numbered sections for non-sequences, placeholder metrics.
