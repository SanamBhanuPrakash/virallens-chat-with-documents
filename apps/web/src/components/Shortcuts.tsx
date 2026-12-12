import { Modal } from "./Dialogs";

/* Only shortcuts that exist. Change a key handler, change this list. */
const GROUPS: [string, [string[], string][]][] = [
  ["Anywhere", [[["Ctrl/⌘", "K"], "Open the command palette"], [["/"], "Go to the question box"], [["?"], "Show this list"], [["Ctrl/⌘", "V"], "Paste a file or image to upload it"], [["Esc"], "Close a dialog, the palette or the evidence page"]]],
  ["Question box", [[["Enter"], "Send the question"], [["Shift", "Enter"], "New line"], [["↑"], "In an empty box: bring back your last question"]]],
  ["Evidence page open", [[["←"], "Previous page (also [ )"], [["→"], "Next page (also ] )"]]],
  ["Lists, tabs and renaming", [[["←", "→"], "Move between tabs"], [["↑", "↓"], "Move in the command palette, Enter to choose"], [["Enter"], "Save a new conversation name"], [["Esc"], "Cancel renaming, or clear the document search"]]],
];
export function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts">
      <div className="space-y-4 text-sm">{GROUPS.map(([name, rows]) => (
        <section key={name}><h3 className="font-semibold">{name}</h3>
          <dl className="mt-1 divide-y divide-rule border-y border-rule">{rows.map(([keys, what]) => (
            <div key={what} className="flex items-center gap-3 py-1.5"><dt className="w-32 shrink-0 flex flex-wrap gap-1">{keys.map((k) => <kbd key={k} className="font-sans text-xs min-w-6 text-center rounded-md border border-rule bg-paper px-1.5 py-0.5">{k}</kbd>)}</dt><dd className="min-w-0 text-ink-2">{what}</dd></div>))}</dl>
        </section>))}</div>
    </Modal>
  );
}
