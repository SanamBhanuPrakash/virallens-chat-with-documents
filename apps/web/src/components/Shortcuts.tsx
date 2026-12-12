"use client";
import { useState } from "react";
import { Modal } from "./Dialogs";

/** Single-key shortcuts can be switched off (WCAG 2.1.4). "/" , "?" and the arrows always work. */
export const singleKeysOn = () => { try { return localStorage.getItem("vl-single-keys") !== "off"; } catch { return true; } };

/* Only shortcuts that exist. Change a key handler, change this list. */
const GROUPS: [string, [string[], string][]][] = [
  ["Ask", [[["/"], "Go to the question box"], [["Enter"], "Send the question"], [["Shift", "Enter"], "New line"], [["↑"], "Empty box: your last question"], [["N"], "New chat"], [["1", "–", "9"], "Open that source"], [["W"], "Why this answer"]]],
  ["Go to", [[["G", "C"], "Chat"], [["G", "D"], "Documents"], [["G", "U"], "Uploads"], [["G", "S"], "Security"]]],
  ["Source page open", [[["←", "["], "Previous page"], [["→", "]"], "Next page"]]],
  ["Anywhere", [[["Ctrl/⌘", "K"], "Command palette"], [["U"], "Choose files to upload"], [["Ctrl/⌘", "V"], "Upload a copied file"], [["Esc"], "Close a panel or dialog"], [["?"], "Show this list"]]],
];
export default function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [single, setSingle] = useState(singleKeysOn);
  const group = ([name, rows]: (typeof GROUPS)[number]) => <div key={name}><h3>{name}</h3><ul>{rows.map(([keys, what]) => <li key={what}><span>{what}</span><span>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span></li>)}</ul></div>;
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" wide>
      <div className="modal-body">
        <div className="keys keys-cols"><div>{group(GROUPS[0]!)}{group(GROUPS[2]!)}</div><div>{group(GROUPS[1]!)}{group(GROUPS[3]!)}</div></div>
        <label className="switch"><input type="checkbox" checked={single} onChange={(e) => { setSingle(e.target.checked); try { localStorage.setItem("vl-single-keys", e.target.checked ? "on" : "off"); } catch { /* private mode */ } }} /> Single-key shortcuts</label>
      </div>
    </Modal>
  );
}
