import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";
import { logger } from "./logger";

let transport: Transporter | null = null;

function transporter(): Transporter {
  if (!transport) {
    const s = env.smtp;
    transport = nodemailer.createTransport({
      host: s.host,
      port: s.port,
      secure: s.port === 465,
      auth: s.user ? { user: s.user, pass: s.pass } : undefined,
    });
  }
  return transport;
}

export class MailNotConfigured extends Error {
  constructor() {
    super("Email isn't configured on this server (SMTP_HOST / MAIL_FROM)");
  }
}

/** True when mail can actually be delivered (or, in development, printed to the server log). */
export function mailAvailable(): boolean {
  return env.smtpConfigured || !env.isProduction;
}

/**
 * Sends a plain-text email. In development without SMTP the message is
 * printed to the server log instead, so sign-in codes can be tested locally.
 * Production without SMTP throws MailNotConfigured.
 */
export async function sendMail(m: { to: string | string[]; subject: string; text: string; replyTo?: string }): Promise<void> {
  const to = Array.isArray(m.to) ? m.to : [m.to];
  if (!to.length) return;
  if (!env.smtpConfigured) {
    if (env.isProduction) throw new MailNotConfigured();
    logger.warn("mail.dev_outbox", { to, subject: m.subject, text: m.text });
    return;
  }
  await transporter().sendMail({ from: env.smtp.from, to, subject: m.subject, text: m.text, replyTo: m.replyTo });
}

/** Best-effort notification to the Ethara team; never fails the user's request. */
export async function notifyTeam(subject: string, text: string, replyTo?: string): Promise<void> {
  const to = env.notifyEmails;
  if (!to.length) return;
  try {
    await sendMail({ to, subject, text, replyTo });
  } catch (err) {
    logger.error("mail.notify_failed", { subject, error: String(err) });
  }
}
