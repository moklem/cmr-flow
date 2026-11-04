import { getTranslations } from 'next-intl/server';
import { normalizeContact, whatsappDigits } from '@/lib/contact/normalize';
import type { DriverContactView } from '@/lib/office/driver-contact';

const linkClass =
  'inline-flex min-h-12 items-center rounded-lg border-2 border-ink px-4 font-semibold underline hover:bg-panel';

/**
 * "Driver contact" block on the record page (SPEC 24.8): call, WhatsApp or mail the driver when a
 * document has a problem. The value was typed by the driver and is not verified. Values are plain
 * text (React escapes them) and every href is built from the normalised value only.
 */
export async function DriverContact({ contact }: { contact: DriverContactView | null }) {
  const t = await getTranslations('office');

  if (!contact) {
    return (
      <section
        data-testid="driver-contact"
        className="mb-6 rounded-lg border-2 border-ink p-4 text-base"
      >
        <h2 className="mb-2 text-xl font-semibold">{t('contact.heading')}</h2>
        <p data-testid="driver-contact-none" className="font-semibold text-warn">
          {t('contact.none')}
        </p>
      </section>
    );
  }

  const phone = contact.channel === 'PHONE' ? normalizeContact('PHONE', contact.value) : null;
  const email = contact.channel === 'EMAIL' ? normalizeContact('EMAIL', contact.value) : null;
  const shown = phone?.ok ? phone.display : contact.value;

  return (
    <section
      data-testid="driver-contact"
      aria-labelledby="driver-contact-h"
      className="mb-6 rounded-lg border-2 border-ink p-4 text-base"
    >
      <h2 id="driver-contact-h" className="mb-2 text-xl font-semibold">
        {t('contact.heading')}
      </h2>
      <p data-testid="driver-contact-value" className="text-lg font-semibold break-words">
        {shown}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {phone?.ok ? (
          <>
            <a href={`tel:${phone.value}`} className={linkClass}>
              {t('contact.call')}
            </a>
            <a
              href={`https://wa.me/${whatsappDigits(phone.value)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass}
            >
              {t('contact.whatsapp')}
            </a>
          </>
        ) : null}
        {email?.ok ? (
          <a href={`mailto:${email.value}`} className={linkClass}>
            {t('contact.email')}
          </a>
        ) : null}
      </div>
      <p className="mt-2 text-ink-muted">{t('contact.note')}</p>
    </section>
  );
}
