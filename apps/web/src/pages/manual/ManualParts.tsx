import { useEffect, useState } from 'react';
import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown, CornerDownRight, Lightbulb } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Flow, Guide } from './content';

const STEP_MS = 2200;

function useReducedMotion() {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return Boolean(reduced);
}

/**
 * A record's life as an animated pipeline: the highlight moves from step to step on its own
 * (pausing while you point at it), a dot travels along the connector, and the note below
 * explains the highlighted step. Click any step to read about it.
 */
export function FlowDiagram({ flow }: { flow: Flow }) {
  const reduced = useReducedMotion();
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [exit, setExit] = useState<number | null>(null);
  const count = flow.steps.length;

  useEffect(() => {
    if (reduced || paused || exit !== null) return;
    const timer = window.setInterval(() => setActive((i) => (i + 1) % count), STEP_MS);
    return () => window.clearInterval(timer);
  }, [reduced, paused, exit, count]);

  const note = exit !== null ? flow.exits?.[exit] : flow.steps[active];

  return (
    <figure
      className="rounded-2xl border border-border bg-surface-muted/50 p-4 sm:p-5"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <figcaption className="eyebrow mb-4 !text-accent">{flow.title}</figcaption>
      <ol className="flex flex-col gap-0 sm:flex-row sm:items-start" aria-label={flow.title}>
        {flow.steps.map((step, i) => {
          const done = exit === null && i < active;
          const current = exit === null && i === active;
          const exits = (flow.exits ?? []).map((e, index) => ({ ...e, index })).filter((e) => e.after === i);
          return (
            <li key={step.label} className="relative flex min-w-0 flex-1 flex-row gap-3 sm:flex-col sm:items-center sm:gap-2">
              {/* Connector to the next step (horizontal on wide screens, vertical on phones). */}
              {i < count - 1 && (
                <>
                  <span aria-hidden className="absolute left-[15px] top-8 h-[calc(100%-1.5rem)] w-0.5 bg-border sm:hidden">
                    <span className={cn('block w-full bg-accent transition-all duration-500', done ? 'h-full' : 'h-0')} />
                  </span>
                  <span aria-hidden className="absolute left-[calc(50%+18px)] right-[calc(-50%+18px)] top-[15px] hidden h-0.5 bg-border sm:block">
                    <span className={cn('block h-full bg-accent transition-all duration-500', done ? 'w-full' : 'w-0')} />
                    {current && !reduced && (
                      <span className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 animate-flow-dot rounded-full bg-accent shadow-[0_0_0_3px] shadow-accent/20" />
                    )}
                  </span>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setExit(null);
                  setActive(i);
                }}
                aria-current={current ? 'step' : undefined}
                className="relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                {current && !reduced && <span aria-hidden className="absolute inset-0 animate-ping-soft rounded-full bg-accent" />}
                <span
                  className={cn(
                    'relative flex size-8 items-center justify-center rounded-full border-2 text-xs font-semibold transition-colors duration-300',
                    current ? 'border-accent bg-accent text-white' : done ? 'border-accent bg-accent-soft text-accent' : 'border-border-strong bg-surface text-ink-subtle',
                  )}
                >
                  {i + 1}
                </span>
                <span className="sr-only">{step.label}</span>
              </button>
              <div className="min-w-0 pb-5 sm:pb-0 sm:text-center">
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    setExit(null);
                    setActive(i);
                  }}
                  className={cn('pt-1 text-sm font-semibold transition-colors sm:pt-0', current ? 'text-accent' : 'text-ink')}
                >
                  {step.label}
                </button>
                {exits.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 sm:justify-center">
                    {exits.map((e) => (
                      <button
                        key={e.label}
                        type="button"
                        onClick={() => setExit(exit === e.index ? null : e.index)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                          exit === e.index
                            ? 'border-danger bg-danger text-white'
                            : 'border-danger/30 bg-danger-soft text-danger hover:border-danger/60',
                        )}
                      >
                        <CornerDownRight aria-hidden className="size-3" />
                        {e.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {note && (
        <p
          key={`${exit ?? 'step'}-${exit ?? active}`}
          aria-live="polite"
          className={cn(
            'mt-3 animate-rise rounded-xl px-3.5 py-2.5 text-sm',
            exit !== null ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-ink',
          )}
        >
          <strong className="font-semibold">{note.label}: </strong>
          {note.note}
        </p>
      )}
    </figure>
  );
}

/** One "how to" as a dropdown with numbered steps. */
export function GuideItem({ guide, defaultOpen }: { guide: Guide; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  useEffect(() => setOpen(Boolean(defaultOpen)), [defaultOpen]);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} className="rounded-2xl border border-border bg-surface transition-shadow data-[state=open]:shadow-raised">
      <Collapsible.Trigger className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-semibold text-ink outline-none hover:bg-surface-muted/60 focus-visible:ring-2 focus-visible:ring-accent/40">
        <span className="flex-1">{guide.title}</span>
        <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-ink-subtle transition-transform duration-200', open && 'rotate-180')} />
      </Collapsible.Trigger>
      <Collapsible.Content className="overflow-hidden data-[state=closed]:animate-collapse-up data-[state=open]:animate-collapse-down">
        <div className="px-4 pb-4">
          <ol className="space-y-2.5">
            {guide.steps.map((step, i) => (
              <li key={step} className="flex gap-3 text-sm text-ink-muted">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
                  {i + 1}
                </span>
                <span className="min-w-0">{step}</span>
              </li>
            ))}
          </ol>
          {guide.tip && (
            <p className="mt-3 flex gap-2 rounded-xl bg-highlight-soft px-3 py-2 text-sm text-highlight-ink">
              <Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0" />
              {guide.tip}
            </p>
          )}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
