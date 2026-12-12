"use client";
// Folders in the library: the rail, the open folder's actions, the create/rename/delete dialogs and "Summarise folder".
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { summaryNow, writeSummary, type Point } from "@/lib/summaries";
import type { Doc } from "@/lib/types";
import { Modal } from "../Dialogs";
import { Icon as Glyph } from "../icons";
import { DocSummary } from "../Summary";
import { Dialog, Icon, isReady, plural, Tag } from "./common";

export type Folder = { id: string; name: string };
export type FolderEdit = { kind: "create"; move?: string[] } | { kind: "rename"; folder: Folder } | { kind: "delete"; folder: Folder; files: number } | null;

export function FolderRail({ folders, docs, current, onOpen, onNew }: { folders: Folder[]; docs: Doc[]; current: string; onOpen: (id: string) => void; onNew: () => void }) {
  const known = new Set(folders.map((f) => f.id));
  const chip = (id: string, name: string, n: number) => (
    <li key={id}><button type="button" className="folder-chip" aria-current={current === id ? "page" : undefined} title={name} onClick={() => onOpen(id)}>
      {id && id !== "unfiled" && <Glyph name="folder" size={16} />}<span>{name}</span><small>{n}</small></button></li>);
  return (
    <nav className="folders" aria-label="Folders">
      <ul>
        {chip("", "All", docs.length)}
        {folders.length > 0 && chip("unfiled", "Unfiled", docs.filter((d) => !d.collection_id || !known.has(d.collection_id)).length)}
        {folders.map((f) => chip(f.id, f.name, docs.filter((d) => d.collection_id === f.id).length))}
        <li><button type="button" className="folder-chip is-new" onClick={onNew}><Glyph name="plus" size={16} /><span>New folder</span></button></li>
      </ul>
    </nav>
  );
}

export function FolderHead({ folder, files, onAsk, onUpload, onSummarise, onEdit }: { folder: Folder; files: Doc[]; onAsk: () => void; onUpload: () => void; onSummarise: () => void; onEdit: (e: FolderEdit) => void }) {
  const ready = files.filter(isReady).length;
  return (
    <section className="folder-head" aria-label={`Folder ${folder.name}`}>
      <div className="folder-title"><h2>{folder.name}</h2><p>{plural(files.length, "file")}{files.length > ready ? `, ${ready} ready to ask about` : ""}</p></div>
      <div className="folder-actions">
        <button type="button" className="btn btn-sm btn-primary" disabled={!ready} onClick={onAsk}><Icon n="chat" s={15} /> Ask this folder</button>
        <button type="button" className="btn btn-sm" onClick={onUpload}><Icon n="upload" s={15} /> Upload here</button>
        <button type="button" className="btn btn-sm" disabled={!ready} onClick={onSummarise}><Glyph name="sparkle" size={15} /> Summarise folder</button>
        <button type="button" className="icon-btn" aria-label={`Rename folder ${folder.name}`} title="Rename folder" onClick={() => onEdit({ kind: "rename", folder })}><Glyph name="edit" /></button>
        <button type="button" className="icon-btn" aria-label={`Delete folder ${folder.name}`} title="Delete folder" onClick={() => onEdit({ kind: "delete", folder, files: files.length })}><Icon n="trash" /></button>
      </div>
      <button type="button" className="folder-drop" onClick={onUpload}><Icon n="upload" s={18} /><span>Drop files here to add them to this folder</span></button>
    </section>
  );
}

export function FolderDialogs({ edit, onClose, onChanged, onOpen, onMove }: { edit: NonNullable<FolderEdit>; onClose: () => void; onChanged: () => unknown; onOpen: (id: string) => void; onMove: (ids: string[], folder: string) => void }) {
  const toast = useToast(); const [name, setName] = useState(edit.kind === "rename" ? edit.folder.name : ""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const next = name.replace(/\s+/g, " ").trim();
  const run = async () => {
    setBusy(true); setError(null);
    try {
      if (edit.kind === "create") {
        const made = await api<Folder>("POST", "collections", { name: next }); await onChanged();
        if (edit.move?.length) onMove(edit.move, made.id); else onOpen(made.id);
        toast(`Folder “${next}” created`, { tone: "ok" });
      } else if (edit.kind === "rename") {
        if (next !== edit.folder.name) { await api("PATCH", `collections/${edit.folder.id}`, { name: next }); await onChanged(); toast("Folder renamed", { tone: "ok" }); }
      } else {
        await api("DELETE", `collections/${edit.folder.id}`); onOpen(""); await onChanged();
        toast(`Folder “${edit.folder.name}” deleted. Its files are in Unfiled.`, { tone: "ok" });
      }
      onClose();
    } catch (e) { setError(e instanceof ApiError && e.message !== "Request failed" ? e.message : "That didn't work. Try again."); setBusy(false); }
  };
  if (edit.kind === "delete") return (
    <Dialog title={`Delete the folder “${edit.folder.name}”?`} confirm="Delete folder" disabled={busy} error={error} onClose={onClose} onConfirm={run}>
      <p>{edit.files ? <><strong>{edit.files === 1 ? "The file in it is kept" : `The ${edit.files} files in it are kept`}</strong> and moved to Unfiled.</> : "The folder is empty."} No file or answer is deleted.</p>
    </Dialog>);
  return (
    <Dialog title={edit.kind === "create" ? "New folder" : "Rename folder"} confirm={edit.kind === "create" ? "Create folder" : "Save"} danger={false} disabled={busy || !next} error={error} onClose={onClose} onConfirm={run}>
      <div className="fgroup"><label htmlFor="folder-name">Folder name</label><input id="folder-name" className="field" maxLength={80} autoComplete="off" placeholder="For example, Finance" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></div>
      {edit.kind === "create" && !!edit.move?.length && <p>{plural(edit.move.length, "selected file")} will be moved into it.</p>}
    </Dialog>);
}

export function FolderSummaries({ folder, files, onClose, onOpen }: { folder: Folder; files: Doc[]; onClose: () => void; onOpen: (d: Doc, p: Point, versionId: string) => void }) {
  const ready = files.filter(isReady); const [running, setRunning] = useState<string | null>(null);
  // one at a time: the model is on a shared quota. Stops at the first failure, which that file's section explains.
  const all = async () => {
    for (const [i, d] of ready.entries()) {
      if (summaryNow(d).summary) continue;
      setRunning(`Summarising file ${i + 1} of ${ready.length}`); await writeSummary(d);
      if (summaryNow(d).error) break;
    }
    setRunning(null);
  };
  return (
    <Modal open wide onClose={onClose} title={`Summaries: ${folder.name}`}>
      <div className="modal-body">
        <div className="sum-all"><button type="button" className="btn btn-sm" aria-disabled={!!running} onClick={() => { if (!running) all(); }}><Glyph name="sparkle" size={15} /> Summarise all missing</button><p role="status">{running ?? `${plural(ready.length, "file")}${files.length > ready.length ? `, ${files.length - ready.length} not ready yet and left out` : ""}`}</p></div>
        {ready.map((d) => <div key={d.id} className="sum-file">
          <p className="sum-name"><Tag name={d.display_name} /><strong>{d.display_name}</strong></p>
          <DocSummary doc={d} title="Main points" onOpen={(p, v) => { onClose(); onOpen(d, p, v); }} />
        </div>)}
      </div>
    </Modal>
  );
}
