import type { ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'text';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  /** Full width block button (field screens). */
  block?: boolean;
};

// Field rules: primary 56 px high, everything else at least 48 px; tokens only, no raw colours.
const VARIANT: Record<ButtonVariant, string> = {
  primary:
    'min-h-14 bg-accent text-on-accent border-2 border-accent hover:bg-accent-strong hover:border-accent-strong disabled:opacity-60',
  secondary: 'min-h-12 bg-surface text-ink border-2 border-ink disabled:opacity-60',
  destructive: 'min-h-12 bg-surface text-bad border-2 border-bad disabled:opacity-60',
  text: 'min-h-12 bg-transparent text-ink underline border-2 border-transparent disabled:opacity-60',
};

export function Button({ variant = 'primary', block = true, className = '', type = 'button', ...rest }: Props) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 text-lg font-semibold ${
        block ? 'w-full' : ''
      } ${VARIANT[variant]} ${className}`}
      {...rest}
    />
  );
}
