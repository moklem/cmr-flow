import { SwRegister } from '@/components/field/SwRegister';

/**
 * Shared shell of the public field pages (capture, verify). Each page sets its own column width:
 * the capture flow is a 480 px phone column, the verify page is 720 px. It also mounts the service
 * worker registration (production only), so the office and API never see a worker.
 */
export default function FieldLayout({ children }: { children: React.ReactNode }) {
  return (
    <SwRegister>
      <div className="min-h-dvh bg-surface text-ink">{children}</div>
    </SwRegister>
  );
}
