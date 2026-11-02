import type { Mailer, MailMessage } from '@/lib/mail';

const ENDPOINT = 'https://api.resend.com/emails';
/** Resend's sandbox sender; replace via MAIL_FROM once a domain is verified. */
const DEFAULT_FROM = 'CMR Flow <onboarding@resend.dev>';

export type ResendOptions = { apiKey: string; from?: string; fetchImpl?: typeof fetch };

/**
 * Plain fetch to the Resend HTTP API (no SDK, no new dependency). Errors carry the HTTP status
 * and Resend's message only; the request body is never logged or echoed.
 */
export class ResendMailer implements Mailer {
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: ResendOptions) {
    this.apiKey = opts.apiKey;
    this.from = opts.from?.trim() || DEFAULT_FROM;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async send(msg: MailMessage): Promise<{ id: string | null }> {
    const payload = {
      from: this.from,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      ...(msg.html !== undefined ? { html: msg.html } : {}),
      ...(msg.attachments?.length
        ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: a.contentBase64 })) }
        : {}),
    };
    const res = await this.fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + this.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => null)) as { id?: unknown; message?: unknown } | null;
    if (!res.ok) {
      const detail = typeof body?.message === 'string' ? `: ${body.message}` : '';
      throw new Error(`Resend rejected the email (HTTP ${res.status})${detail}`);
    }
    return { id: typeof body?.id === 'string' ? body.id : null };
  }
}
