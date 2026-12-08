import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ArrowUpRight, BookOpen, Info, Search, Users2 } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader } from '@/components/app/PageHeader';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { MANUAL, MANUAL_GROUPS, sectionForPath, type ManualSection } from './content';
import { FlowDiagram, GuideItem } from './ManualParts';

const normalise = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

function sectionText(s: ManualSection) {
  return normalise(
    [
      s.title,
      s.summary,
      s.who ?? '',
      ...(s.goodToKnow ?? []),
      ...(s.flows ?? []).flatMap((f) => [f.title, ...f.steps.flatMap((st) => [st.label, st.note]), ...(f.exits ?? []).flatMap((e) => [e.label, e.note])]),
      ...s.guides.flatMap((g) => [g.title, ...g.steps, g.tip ?? '']),
    ].join(' '),
  );
}

const guideMatches = (q: string, g: ManualSection['guides'][number]) => normalise([g.title, ...g.steps, g.tip ?? ''].join(' ')).includes(q);

/**
 * The user manual: how every tab works, with animated status flows and step-by-step guides.
 * By default it shows only the tabs the reader can use; anyone can switch to the whole system.
 */
export default function ManualPage() {
  const { canAny } = useAuth();
  const location = useLocation();
  const [query, setQuery] = useState('');
  const [onlyMine, setOnlyMine] = useState(true);
  const [activeId, setActiveId] = useState<string>(MANUAL[0]!.id);
  const q = normalise(query.trim());

  const sections = useMemo(
    () =>
      MANUAL.filter((s) => !onlyMine || !s.anyOf || canAny(...s.anyOf)).filter((s) => !q || sectionText(s).includes(q)),
    [onlyMine, q, canAny],
  );
  const groups = MANUAL_GROUPS.map((g) => ({ group: g, items: sections.filter((s) => s.group === g) })).filter((g) => g.items.length);

  // Open at the section named in the link (e.g. from a page's Help button).
  useEffect(() => {
    // "?from=/sales" comes from the Help button in the top bar.
    const from = new URLSearchParams(location.search).get('from');
    const id = from ? sectionForPath(from) : decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    if (from) window.history.replaceState(null, '', `/manual#${id}`);
    if (!sections.some((s) => s.id === id)) setOnlyMine(false);
    const timer = window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash, location.search]);

  // Highlight the section being read in the contents: the last one whose top has
  // passed under the top bar.
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      let current = sections[0]?.id;
      for (const s of sections) {
        const top = document.getElementById(s.id)?.getBoundingClientRect().top;
        if (top === undefined || top > 140) break;
        current = s.id;
      }
      if (current) setActiveId(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [sections]);

  const jump = (id: string) => {
    window.history.replaceState(null, '', `#${id}`);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <>
      <PageHeader
        title="User Manual"
        description="How every tab works: what it is for, how records move from step to step, and how to do each task. Click a step in a flow to read about it, and open a guide for the steps."
      />

      <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the manual, e.g. “receive goods”, “reverse payment”, “transfer”"
            aria-label="Search the manual"
            className="pl-9"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 px-1 text-sm text-ink-muted">
          <Switch checked={onlyMine} onCheckedChange={setOnlyMine} />
          Only tabs I can use
        </label>
      </div>

      <div className="grid gap-8 lg:grid-cols-[230px_minmax(0,1fr)]">
        <nav aria-label="Manual contents" className="hidden lg:block">
          <div className="sticky top-20 max-h-[calc(100vh-6rem)] space-y-4 overflow-y-auto pr-2">
            {groups.map(({ group, items }) => (
              <div key={group}>
                <p className="eyebrow mb-1.5">{group}</p>
                <ul className="space-y-0.5">
                  {items.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => jump(s.id)}
                        aria-current={activeId === s.id ? 'location' : undefined}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors',
                          activeId === s.id ? 'bg-accent text-white' : 'text-ink-muted hover:bg-surface-muted hover:text-ink',
                        )}
                      >
                        <s.icon aria-hidden className="size-3.5 shrink-0" />
                        <span className="truncate">{s.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        <div className="min-w-0 space-y-10">
          {groups.length === 0 && (
            <div className="rounded-2xl border border-dashed border-border-strong p-10 text-center">
              <BookOpen aria-hidden className="mx-auto size-8 text-ink-subtle" />
              <p className="mt-3 font-medium text-ink">Nothing matches “{query}”</p>
              <p className="mt-1 text-sm text-ink-muted">
                Try other words{onlyMine ? ', or turn off “Only tabs I can use” to search the whole system' : ''}.
              </p>
            </div>
          )}
          {groups.map(({ group, items }) => (
            <section key={group} aria-labelledby={`group-${group}`}>
              <h2 id={`group-${group}`} className="eyebrow mb-3 !text-accent">
                {group}
              </h2>
              <div className="space-y-6">
                {items.map((s) => (
                  <ManualSectionCard key={s.id} section={s} query={q} canOpen={!s.anyOf || canAny(...s.anyOf)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}

function ManualSectionCard({ section: s, query, canOpen }: { section: ManualSection; query: string; canOpen: boolean }) {
  return (
    <article id={s.id} className="scroll-mt-24 rounded-3xl border border-border bg-surface p-5 shadow-card sm:p-6">
      <header className="flex flex-wrap items-start gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <s.icon aria-hidden className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-semibold tracking-tight text-ink">{s.title}</h3>
          <p className="mt-1 max-w-3xl text-sm text-ink-muted">{s.summary}</p>
          {s.who && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-1 text-xs text-ink-muted">
              <Users2 aria-hidden className="size-3.5" /> {s.who}
            </p>
          )}
        </div>
        {s.to && canOpen && (
          <Link
            to={s.to}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-border px-3 py-1.5 text-sm font-medium text-accent transition-colors hover:border-accent hover:bg-accent-soft"
          >
            Open {s.title.split(',')[0]} <ArrowUpRight aria-hidden className="size-4" />
          </Link>
        )}
        {!canOpen && (
          <span className="shrink-0 rounded-full bg-surface-muted px-2.5 py-1 text-xs text-ink-subtle">Not available to your role</span>
        )}
      </header>

      {s.flows?.map((flow) => (
        <div key={flow.title} className="mt-5">
          <FlowDiagram flow={flow} />
        </div>
      ))}

      <div className="mt-5 space-y-2">
        <p className="eyebrow">How to</p>
        {s.guides.map((g, i) => (
          <GuideItem key={g.title} guide={g} defaultOpen={query ? guideMatches(query, g) : i === 0 && s.guides.length === 1} />
        ))}
      </div>

      {s.goodToKnow && (
        <div className="mt-5 rounded-2xl bg-info-soft/60 p-4">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-info">
            <Info aria-hidden className="size-4" /> Good to know
          </p>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-muted marker:text-info">
            {s.goodToKnow.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
