try { process.loadEnvFile(new URL("../../../.env", import.meta.url)); } catch { /* CI provides env */ }
