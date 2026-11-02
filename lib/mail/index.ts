import { env } from '@/lib/env';
import { ConsoleMailer } from '@/lib/mail/console';
import { ResendMailer } from '@/lib/mail/resend';

export type MailMessage = {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; contentBase64: string }[];
};

/** D-07: email goes through this interface so the transport can change without touching callers. */
export interface Mailer {
  send(msg: MailMessage): Promise<{ id: string | null }>;
}

export type MailConfig = { RESEND_API_KEY?: string; MAIL_FROM?: string };

/**
 * Resend over HTTPS when RESEND_API_KEY is set (Render blocks outbound SMTP), otherwise the
 * console fallback. Not wired into any Phase 1 flow; real sending starts in Phase 3.
 */
export function getMailer(config?: MailConfig): Mailer {
  const cfg = config ?? { RESEND_API_KEY: env.RESEND_API_KEY, MAIL_FROM: env.MAIL_FROM };
  const apiKey = cfg.RESEND_API_KEY?.trim();
  if (apiKey) return new ResendMailer({ apiKey, from: cfg.MAIL_FROM });
  return new ConsoleMailer();
}
