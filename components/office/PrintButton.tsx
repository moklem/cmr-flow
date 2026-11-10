'use client';

import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/Button';

/** Opens the browser print dialog. Hidden in the printed output. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button variant="primary" block={false} className="print:hidden" onClick={() => window.print()}>
      <Printer aria-hidden="true" size={20} />
      {label}
    </Button>
  );
}
