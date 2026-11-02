'use client';

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export type RecordTab = {
  id: string;
  label: string;
  /** Small count next to the label (open flags). */
  count?: number;
  panel: ReactNode;
};

/**
 * Accessible tabs for the record page (UI-SPEC O3): Fields / Flags / Versions / Audit trail.
 * Roving tabindex with arrow-key, Home and End navigation; the active tab carries the accent
 * underline. All panels are rendered by the server and only hidden, so switching is instant and
 * the page state of the field editor survives a tab change.
 */
export function RecordTabs({ tabs, label }: { tabs: RecordTab[]; label: string }) {
  const [active, setActive] = useState(tabs[0]?.id ?? '');
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function move(to: number) {
    const next = tabs[(to + tabs.length) % tabs.length];
    if (!next) return;
    setActive(next.id);
    refs.current[next.id]?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key === 'ArrowRight') move(index + 1);
    else if (e.key === 'ArrowLeft') move(index - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(tabs.length - 1);
    else return;
    e.preventDefault();
  }

  return (
    <div>
      <div role="tablist" aria-label={label} className="mb-6 flex gap-1 border-b border-line-soft">
        {tabs.map((tab, i) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                refs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(tab.id)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={`-mb-px inline-flex min-h-10 items-center gap-2 border-b-4 px-4 text-base ${
                selected ? 'border-accent font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink'
              }`}
            >
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span className="rounded-full bg-panel px-2 text-base font-semibold tabular-nums">{tab.count}</span>
              )}
            </button>
          );
        })}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`panel-${tab.id}`}
          aria-labelledby={`tab-${tab.id}`}
          hidden={tab.id !== active}
          tabIndex={0}
        >
          {tab.panel}
        </div>
      ))}
    </div>
  );
}
