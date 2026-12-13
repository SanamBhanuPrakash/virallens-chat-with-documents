import { z } from "zod";

export const email = z.string().trim().toLowerCase().email().max(254);
export const password = z.string().min(10, "Use at least 10 characters").max(200);
export const SignupBody = z.object({ email, password });
export const LoginBody = z.object({ email, password: z.string().min(1).max(200), code: z.string().min(6).max(12).optional() });
export const ForgotPasswordBody = z.object({ email });
export const ResetPasswordBody = z.object({ token: z.string().trim().min(1, "Reset link is invalid or has expired.").max(256), password });
export const ChangePasswordBody = z.object({ current: z.string().min(1).max(200), next: password });
export const TotpCodeBody = z.object({ code: z.string().min(6).max(12) });
export const TotpDisableBody = z.object({ password: z.string().min(1).max(200), code: z.string().min(6).max(12) });
export const DeleteAccountBody = z.object({ password: z.string().min(1).max(200), code: z.string().min(6).max(12).optional(), confirm: z.literal("DELETE") });

export const UploadIntentBody = z.object({
  filename: z.string().min(1).max(255),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  mode: z.enum(["auto", "new", "replace"]).default("auto"),
  targetDocumentId: z.string().uuid().optional(),
  expectedGeneration: z.number().int().nonnegative().optional(),
  /** Folder for a new document. Ignored when replacing: the document keeps its folder. */
  collectionId: z.string().uuid().nullish(),
});
export type UploadIntentBody = z.infer<typeof UploadIntentBody>;

export const Scope = z.union([
  z.object({ type: z.literal("all") }),
  z.object({ type: z.literal("collection"), id: z.string().uuid() }),
  z.object({ type: z.literal("documents"), ids: z.array(z.string().uuid()).min(1).max(50) }),
]);
export type Scope = z.infer<typeof Scope>;
export const CreateConversationBody = z.object({ scope: Scope.optional() });
export const ChatBody = z.object({ conversationId: z.string().uuid(), question: z.string().min(1).max(2000), scope: Scope.optional() });
export type ChatBody = z.infer<typeof ChatBody>;
export const FeedbackBody = z.object({ rating: z.union([z.literal(1), z.literal(-1)]) });
export const CollectionBody = z.object({ name: z.string().trim().min(1).max(80) });
export const PatchDocumentBody = z.object({ collectionId: z.string().uuid().nullable() });

export const SummaryBody = z.object({ refresh: z.boolean().optional() });
/** Every point passed the grounding checks against one passage of this version; `excerpt` is taken from that passage. */
export type SummaryPoint = { text: string; pageStart: number; pageEnd: number; excerpt: string };
/** `coverage` is how much of the document was actually read, in equal-sized parts. */
export type Summary = { versionId: string; createdAt: string; points: SummaryPoint[]; coverage: { partsRead: number; partsTotal: number } };
export type SummaryResponse = { summary: Summary | null };

/** Title as typed by the user: control characters and runs of whitespace are flattened BEFORE the 1..80 limit is applied. */
export const RenameConversationBody = z.object({
  title: z.string().max(400).transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).pipe(z.string().min(1, "A title is required").max(80, "Use at most 80 characters")),
});
export type RenameConversationBody = z.infer<typeof RenameConversationBody>;

/** What the checks did to an answer. It never carries the text of anything that was removed. */
export const Calculation = z.object({ op: z.enum(["sum", "diff", "avg", "pct", "max", "min"]), operands: z.array(z.number()), result: z.number() });
export const VerificationReport = z.object({
  checkedBy: z.enum(["rules+model", "rules"]),
  documentsSearched: z.number().int().nonnegative(),
  passagesConsidered: z.number().int().nonnegative(),
  kept: z.array(z.string()),
  removed: z.array(z.object({ reason: z.string() })),
  calculations: z.array(Calculation),
  /** Milliseconds from the question arriving to the verified (or withheld) answer. Absent on answers saved before it was recorded. */
  elapsedMs: z.number().int().nonnegative().optional(),
});
export type Calculation = z.infer<typeof Calculation>;
export type VerificationReport = z.infer<typeof VerificationReport>;

/** `progress` on GET /v1/documents items and on GET /v1/documents/:id: the last step ingestion recorded, null unless the document is
 *  processing (and until the first step is recorded). `done`/`total` count pages (reading), scanned pages (ocr) or passages (indexing). */
export type DocumentProgress = { stage: "reading" | "ocr" | "indexing"; done: number; total: number };
/** Added to each entry of `versions` on GET /v1/documents/:id. */
export type VersionExtras = { encrypted: boolean; tables_count: number };

export type DuplicateUpload = { duplicate: { documentId: string; name: string } };
export type RetryResult = { status: "queued" };
export type ConversationExport = { filename: string; markdown: string };

export type Outcome = "supported" | "partial" | "conflicting" | "insufficient" | "revoked" | "error";
export type Citation = { eid: string; documentId: string; versionId: string; docName: string; versionNo: number; pageStart: number; pageEnd: number; section: string | null; kind: string; excerpt: string; bbox: unknown };
export type ChatEvent =
  | { event: "status"; data: { phase: "searching" | "evaluating" | "drafting" | "verifying"; evidence?: number; documents?: number } }
  | { event: "evidence"; data: { eid: string; docName: string; versionNo: number; pageStart: number; pageEnd: number; kind: string }[] }
  | { event: "delta"; data: { text: string } }
  | { event: "citations_verified"; data: { messageId: string; outcome: Outcome; text: string; droppedCount: number; citations: Citation[]; report: VerificationReport; followups: string[] } }
  | { event: "abstained" | "revoked"; data: { messageId: string; text: string; reason: string; report: VerificationReport } }
  | { event: "error"; data: { code: string; message: string } }
  | { event: "done"; data: Record<string, never> };

export const SESSION_COOKIE = "vl_session";
