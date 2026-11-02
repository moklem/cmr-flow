/**
 * Shared shell of the public field pages (capture, verify). Each page sets its own column width:
 * the capture flow is a 480 px phone column, the verify page is 720 px.
 */
export default function FieldLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-dvh bg-surface text-ink">{children}</div>;
}
