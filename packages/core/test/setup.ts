try { process.loadEnvFile(new URL("../../../.env", import.meta.url)); } catch { /* CI provides env */ }
process.env.LLM_PROVIDER = "mock"; process.env.LLM_FALLBACK = "none"; process.env.EMBEDDING_PROVIDER = "local"; process.env.OCR_PROVIDER = "none"; process.env.EMAIL_PROVIDER = "none";   // tests never spend provider quota
