import { z } from "zod";

const bool = z.string().optional().transform((v) => v === "true");
const optStr = z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined));

export function parseEmailFrom(raw: string): { name: string; email: string } {
  const m = /^\s*(?:"([^"]+)"|([^<>]+?))\s*<\s*([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)\s*>\s*$/.exec(raw);
  if (m) return { name: (m[1] ?? m[2] ?? "ViralLens").trim() || "ViralLens", email: m[3]!.trim() };
  const email = raw.trim();
  if (/^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(email)) return { name: "ViralLens", email };
  throw new Error("invalid EMAIL_FROM");
}

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  DATABASE_APP_URL: z.string().min(1),
  DATABASE_OWNER_URL: z.string().optional(),
  APP_DB_PASSWORD: z.string().optional(),
  // "database" keeps file objects in Postgres (no object-storage account needed); the S3_* settings are then unused.
  STORAGE_DRIVER: z.enum(["s3", "database"]).default("s3"),
  S3_INTERNAL_ENDPOINT: z.string().default(""),
  S3_PUBLIC_ENDPOINT: z.string().default(""),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().default(""),
  S3_ACCESS_KEY_ID: z.string().default(""),
  S3_SECRET_ACCESS_KEY: z.string().default(""),
  S3_FORCE_PATH_STYLE: bool,
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  API_PUBLIC_ORIGIN: z.string().optional(),   // origin the BROWSER uses for authorised file downloads (defaults to http://localhost:PORT)
  PROXY_SECRET: z.string().min(24),
  COOKIE_SECURE: bool,
  ENABLE_EMBEDDED_WORKER: bool,
  LLM_PROVIDER: z.enum(["anthropic", "openai", "gemini", "groq", "mock"]).default("mock"),
  LLM_FALLBACK: z.enum(["anthropic", "openai", "gemini", "groq", "none"]).default("none"),
  OCR_PROVIDER: z.enum(["gemini", "anthropic", "openai", "none"]).default("none"),
  OCR_MODEL: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
  EMBEDDING_PROVIDER: z.enum(["openai", "gemini", "local"]).default("local"),
  EMBEDDING_MODEL: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  OCR_MAX_PAGES: z.coerce.number().default(15),
  MAX_UPLOAD_BYTES: z.coerce.number().default(25 * 1024 * 1024),
  MAX_PAGES: z.coerce.number().default(300),
  DAILY_CHAT_LIMIT: z.coerce.number().default(200),
  DAILY_UPLOAD_LIMIT: z.coerce.number().default(40),
  EXACT_SEARCH_CHUNK_THRESHOLD: z.coerce.number().default(5000),
  AI_KILL_SWITCH: bool,
  ANSWER_JUDGE: z.string().default("true").transform((v) => v !== "false"),   // second-pass entailment + relevance check
  SIGNUP_PER_HOUR_PER_IP: z.coerce.number().default(30),
  CHAT_PER_MINUTE: z.coerce.number().default(12),
  HNSW_EF_SEARCH: z.coerce.number().default(200),
  EMAIL_PROVIDER: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.enum(["none", "brevo"]).default("none")),
  BREVO_API_KEY: optStr,
  EMAIL_FROM: optStr,
}).superRefine((c, ctx) => {
  if (c.STORAGE_DRIVER === "s3") for (const k of ["S3_INTERNAL_ENDPOINT", "S3_PUBLIC_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) if (!c[k]) ctx.addIssue({ code: "custom", path: [k], message: "required" });
  // files in the database must be sealed: the key is not optional there
  if (c.STORAGE_DRIVER === "database" && !process.env.APP_MASTER_KEY) ctx.addIssue({ code: "custom", path: ["APP_MASTER_KEY"], message: "required" });
  if (c.EMAIL_PROVIDER === "brevo") {
    if (!c.BREVO_API_KEY) ctx.addIssue({ code: "custom", path: ["BREVO_API_KEY"], message: "required" });
    if (!c.EMAIL_FROM) ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "required" });
    else { try { parseEmailFrom(c.EMAIL_FROM); } catch { ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "must be an email address" }); } }
  }
});
export type Config = z.infer<typeof schema>;
let cached: Config | undefined;
export function config(): Config {
  if (!cached) {
    const r = schema.safeParse(process.env);
    if (!r.success) {
      const keys = r.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid environment configuration (check: ${keys})`);
    }
    cached = r.data;
  }
  return cached;
}
export const EMBED_DIM = 768;
