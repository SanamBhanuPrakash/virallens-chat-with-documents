import { config, parseEmailFrom } from "./config.js";

export type MailMessage = { to: string; subject: string; text: string; html: string };
export type MailTransport = (msg: MailMessage) => Promise<void> | void;

let testTransport: MailTransport | null = null;

/** Installs an in-memory fake transport for tests, or passes null to restore normal delivery. */
export function setMailTransport(transport: MailTransport | null): void {
  testTransport = transport;
}

export function emailEnabled(): boolean {
  return testTransport !== null || config().EMAIL_PROVIDER === "brevo";
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** Sends a single transactional email via the configured provider (or test transport) with a hard timeout.
 *  Errors intentionally omit recipient addresses, links, tokens, API keys, and email bodies. */
export async function sendMail(msg: MailMessage, opts?: { timeoutMs?: number }): Promise<void> {
  if (testTransport) {
    await testTransport(msg);
    return;
  }
  const c = config();
  if (c.EMAIL_PROVIDER !== "brevo" || !c.BREVO_API_KEY || !c.EMAIL_FROM) {
    throw Object.assign(new Error("email provider is not configured"), { code: "email_not_configured" });
  }
  const sender = parseEmailFrom(c.EMAIL_FROM);
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let res: Response;
  try {
    res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": c.BREVO_API_KEY,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender,
        to: [{ email: msg.to }],
        subject: msg.subject,
        textContent: msg.text,
        htmlContent: msg.html,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e: any) {
    const code = e?.name === "TimeoutError" || e?.name === "AbortError" ? "email_timeout" : "email_network_error";
    throw Object.assign(new Error(code), { code });
  }
  if (!res.ok) {
    const code = `email_http_${res.status}`;
    throw Object.assign(new Error(code), { code, status: res.status });
  }
}
