import type { FormHTMLAttributes, ReactNode } from 'react';

type Props = {
  children: ReactNode;
  /** The one main action. Always rendered LAST in the bottom bar, so it sits at the same place on every screen. */
  primary?: ReactNode;
  /** Secondary action(s), directly above the primary button (one button or a 2-column row). */
  secondary?: ReactNode;
  /** A short reason why the primary button is disabled; rendered above the buttons. */
  hint?: ReactNode;
  /** When given, the screen root is a `<form>` (the primary button is then the submit button). */
  formProps?: FormHTMLAttributes<HTMLFormElement>;
  /** Tight spacing for the photo screens that give the photo every spare pixel. */
  compact?: boolean;
  /** Screen specific test hooks on the body; every body also carries data-screen-body for the no-scroll check. */
  bodyProps?: { 'data-testid'?: string; 'data-file-name'?: string; 'aria-live'?: 'polite' };
};

/**
 * One driver screen: a body that takes the remaining height of the 100dvh column and a bottom
 * action bar. The primary button is always the LAST element of the bar, so its bottom edge is the
 * same on every screen and the thumb finds it at the same place (SPEC 24.6). The body must fit
 * without scrolling; its overflow-y-auto is only a safety net for extreme font scaling.
 */
export function FieldScreen({ children, primary, secondary, hint, formProps, bodyProps, compact }: Props) {
  const inner = (
    <>
      <div
        {...bodyProps}
        data-screen-body=""
        data-testid={bodyProps?.['data-testid'] ?? 'screen-body'}
        className={`flex min-h-0 flex-1 flex-col overflow-y-auto ${compact ? 'gap-2' : 'gap-3 pb-2'}`}
      >
        {children}
      </div>
      <div
        data-testid="action-bar"
        className="flex shrink-0 flex-col gap-2 bg-surface pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        {hint}
        {secondary}
        {primary}
      </div>
    </>
  );
  const rootClass = 'flex min-h-0 flex-1 flex-col';
  if (formProps) {
    return (
      <form {...formProps} className={rootClass}>
        {inner}
      </form>
    );
  }
  return <div className={rootClass}>{inner}</div>;
}
