import type { Report } from "./report";
export type Doc = { id: string; display_name: string; status: "processing" | "ready" | "ready_with_warnings" | "failed" | "deleting" | "uploading"; generation: number; collection_id: string | null; created_at: string; version_no: number; page_count: number | null; size_bytes: number | null; error_code: string | null; error_message: string | null; diagnostics: any; version_count: number; current_version_id: string; thumb_url?: string | null; progress?: { stage: "reading" | "ocr" | "indexing"; done: number; total: number } | null };
export type Conv = { id: string; title: string; scope: any; updated_at: string };
export type Cite = { eid: string; documentId: string; versionId: string; docName: string; versionNo: number; pageStart: number; pageEnd: number; section?: string | null; kind?: string; excerpt: string; bbox: any; highlight?: string[]; isCurrent?: boolean };
export type Msg = { id: string; role: "user" | "assistant"; content: string; outcome?: string | null; redacted?: boolean; citations: Cite[]; draft?: boolean; phase?: string; error?: string; feedback?: 1 | -1; justVerified?: boolean; question?: string; report?: Report | null; followups?: string[]; stopped?: boolean; searched?: { id: string; name: string; pages: number | null }[] };
export type Focus = { documentId: string; versionId: string; docName: string; versionNo: number; page: number; pageEnd?: number; excerpt?: string; bbox?: any; highlight?: string[]; isCurrent?: boolean; eid?: string; siblings?: Cite[]; terms?: string[]; tab?: "page" | "text"; msgId?: string; from?: "summary" };
export const ERR_TEXT: Record<string, string> = {
  no_readable_content: "No readable text was found in this file. If it is a scan or a photo, it needs OCR, which reads text from images.", image_too_large: "This image is too large to read. Save a smaller copy (under 40 megapixels) and upload that.", ocr_unavailable: "This file is an image or a scan, and OCR (reading text from images) is not enabled on this server.", ocr_daily_quota: "The daily OCR limit was reached. Try again tomorrow.", encrypted: "This PDF is password-protected, so it can't be read.", corrupt: "This file looks damaged and couldn't be opened.",
  too_many_pages: "This document has more pages than the limit allows.", unsupported_content: "The file's contents don't match its type.", retries_exhausted: "Processing kept failing.", parse_timeout: "Reading this file took too long.", provider_quota_exhausted: "The AI provider's quota is used up for now, so this couldn't be indexed. Try again later, or use a paid key.",
};
export const OUTCOME: Record<string, { label: string; dot: string }> = {
  supported: { label: "Supported by your documents", dot: "dot-ok" }, partial: { label: "Partly supported", dot: "dot-warn" }, conflicting: { label: "Sources disagree", dot: "dot-warn" },
  insufficient: { label: "Not enough evidence", dot: "" }, revoked: { label: "Withheld", dot: "dot-bad" },
};

export type SearchHit = { documentId: string; name: string; versionId: string; versionNo: number; page: number; pageEnd: number; kind: string; snippet: string; chunkId: string };
export type SearchResult = { query: string; documents: { documentId: string; name: string; versionNo: number; nameMatch: boolean; hits: SearchHit[] }[] };
