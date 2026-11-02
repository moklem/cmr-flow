import { log } from '@/lib/log';
import type { Mailer, MailMessage } from '@/lib/mail';

type InfoLogger = { info: (obj: object, msg?: string) => void };

/**
 * Local and demo fallback: nothing leaves the process. Logs metadata only (recipient count,
 * subject, sizes); never the body, the recipients' addresses or the attachments (T-01-69).
 */
export class ConsoleMailer implements Mailer {
  constructor(private readonly logger: InfoLogger = log) {}

  async send(msg: MailMessage): Promise<{ id: string | null }> {
    this.logger.info(
      {
        recipients: msg.to.length,
        subject: msg.subject,
        textBytes: Buffer.byteLength(msg.text, 'utf8'),
        hasHtml: msg.html !== undefined,
        attachments: (msg.attachments ?? []).map((a) => ({ filename: a.filename, base64Chars: a.contentBase64.length })),
      },
      'mail not sent (console mailer)',
    );
    return { id: null };
  }
}
