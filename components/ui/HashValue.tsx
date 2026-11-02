'use client';

import { Copy } from 'lucide-react';
import { useState } from 'react';

type Props = {
  value: string;
  label: string;
  copyLabel: string;
  copiedLabel: string;
  showFullLabel: string;
};

/** Hash at 16 px mono, middle-truncated, with a Copy button; the full value sits in a details block. */
export function HashValue({ value, label, copyLabel, copiedLabel, showFullLabel }: Props) {
  const [copied, setCopied] = useState(false);
  const short = value.length > 20 ? `${value.slice(0, 10)}…${value.slice(-10)}` : value;

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be unavailable (insecure context); the full value stays selectable below.
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-base break-all" data-testid="hash-short">
          {short}
        </code>
        <button
          type="button"
          onClick={copy}
          aria-label={`${copyLabel}: ${label}`}
          className="inline-flex min-h-12 items-center gap-1 rounded-lg border-2 border-ink px-3 text-base font-semibold"
        >
          <Copy aria-hidden="true" size={20} />
          <span aria-live="polite">{copied ? copiedLabel : copyLabel}</span>
        </button>
      </div>
      <details className="mt-1">
        <summary className="min-h-12 cursor-pointer py-2 text-base text-ink-muted">{showFullLabel}</summary>
        <code className="font-mono text-base break-all select-all">{value}</code>
      </details>
    </div>
  );
}
