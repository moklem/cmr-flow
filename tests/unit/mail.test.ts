import { describe, expect, it, vi } from 'vitest';
import { getMailer } from '@/lib/mail';
import { ConsoleMailer } from '@/lib/mail/console';
import { ResendMailer } from '@/lib/mail/resend';

const MSG = {
  to: ['a@example.test', 'b@example.test'],
  subject: 'Delivery receipt',
  text: 'SECRET-BODY-TEXT with a consignee name',
  html: '<p>SECRET-BODY-HTML</p>',
  attachments: [{ filename: 'cmr.pdf', contentBase64: 'U0VDUkVULUFUVEFDSE1FTlQ=' }],
};

describe('getMailer (D-07)', () => {
  it('picks the console mailer without a Resend key', () => {
    expect(getMailer({})).toBeInstanceOf(ConsoleMailer);
    expect(getMailer({ RESEND_API_KEY: '   ', MAIL_FROM: 'x@example.test' })).toBeInstanceOf(ConsoleMailer);
  });

  it('picks the Resend mailer when a key is set', () => {
    expect(getMailer({ RESEND_API_KEY: 're_test_key' })).toBeInstanceOf(ResendMailer);
  });
});

describe('ConsoleMailer', () => {
  it('logs metadata only, never the body, addresses or attachment content', async () => {
    const info = vi.fn();
    const result = await new ConsoleMailer({ info }).send(MSG);
    expect(result).toEqual({ id: null });
    expect(info).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).toContain('Delivery receipt');
    expect(logged).not.toContain('SECRET-BODY');
    expect(logged).not.toContain('a@example.test');
    expect(logged).not.toContain(MSG.attachments[0]!.contentBase64);
  });
});

describe('ResendMailer', () => {
  it('posts JSON to the Resend API with a bearer key and returns the message id', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'msg_123' }, { status: 200 }));
    const mailer = new ResendMailer({ apiKey: 're_test_key', from: 'CMR Flow <noreply@example.test>', fetchImpl });
    const result = await mailer.send(MSG);

    expect(result).toEqual({ id: 'msg_123' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      from: 'CMR Flow <noreply@example.test>',
      to: MSG.to,
      subject: MSG.subject,
      text: MSG.text,
      html: MSG.html,
      attachments: [{ filename: 'cmr.pdf', content: MSG.attachments[0]!.contentBase64 }],
    });
  });

  it('falls back to the sandbox sender and omits empty optional parts', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ id: 'msg_1' }));
    await new ResendMailer({ apiKey: 'k', fetchImpl }).send({ to: ['a@example.test'], subject: 's', text: 't' });
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as Record<
      string,
      unknown
    >;
    expect(body.from).toBe('CMR Flow <onboarding@resend.dev>');
    expect(body).not.toHaveProperty('html');
    expect(body).not.toHaveProperty('attachments');
  });

  it('throws with the HTTP status on an error and never echoes the request body', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ message: 'Invalid API key' }, { status: 401 }));
    const err = (await new ResendMailer({ apiKey: 'bad', fetchImpl }).send(MSG).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('401');
    expect(err.message).toContain('Invalid API key');
    expect(err.message).not.toContain('SECRET-BODY');
  });
});
