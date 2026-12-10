import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Trash2 } from 'lucide-react';
import {
  JOURNAL_HELD_REASON_LABELS,
  LEDGER_FOREIGN_CURRENCIES,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  type JournalEntryDto,
  type LedgerForeignCurrency,
  type PaymentMethod,
  type UnallocatedExpenseDto,
} from '@tsm/shared';
import { ConfirmDialog } from '@/components/app/dialogs';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { formatDate, todayIso } from '@/lib/format';
import { qk } from '@/lib/queryKeys';
import { ExpenseCategoriesSection } from './ExpenseCategoriesSection';
import { LedgerTable } from './LedgerTable';
import { accountLabel, ghs, useFxRates, useLedgerAccountOptions, useLedgerExceptions, useLedgerSettings } from './ledgerData';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function useRunAndRefresh() {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  return async <T,>(fn: () => Promise<T>, success: string) => {
    try {
      const out = await run(fn, { success });
      void queryClient.invalidateQueries({ queryKey: qk.ledger });
      return { ok: true as const, out };
    } catch {
      // The error dialog already explained the failure.
      return { ok: false as const };
    }
  };
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border/70 px-5 py-4">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        <p className="mt-0.5 text-sm text-ink-muted">{description}</p>
      </div>
      {children}
    </Card>
  );
}

// ── Exceptions ─────────────────────────────────────────────────────────────────

export function LedgerExceptionsPage() {
  const query = useLedgerExceptions();
  const x = query.data;
  return (
    <>
      <PageHeader
        title="Exceptions"
        description="What the automatic postings could not settle on their own. None of it is in the books until you deal with it here."
      />
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : !x ? (
        <Skeleton className="h-40 w-full rounded-3xl" />
      ) : (
        <div className="space-y-5">
          <Section
            title={`Held entries (${x.held.length})`}
            description="Foreign-currency records wait for an exchange rate for their date; stock with no cost waits for a unit cost."
          >
            {x.held.length === 0 ? (
              <EmptyState title="Nothing held" description="Every automatic entry is in the books." />
            ) : (
              <LedgerTable
                caption="Held entries"
                rows={x.held}
                rowKey={(e) => e.id}
                columns={[
                  {
                    key: 'entry',
                    header: 'Entry',
                    cell: (e) => (
                      <div>
                        <Link to={`/accounting/journals?open=${e.id}`} className="font-medium text-accent hover:underline">
                          {e.number}
                        </Link>
                        <div className="text-xs text-ink-subtle">{formatDate(e.date)}</div>
                      </div>
                    ),
                  },
                  { key: 'memo', header: 'Description', cell: (e) => e.memo },
                  { key: 'why', header: 'Waiting for', cell: (e) => (e.heldReason ? JOURNAL_HELD_REASON_LABELS[e.heldReason] : '') },
                  { key: 'amount', header: 'Amount', align: 'right', cell: (e) => (e.heldReason === 'missing_rate' ? `${e.currency} ${Number(e.total).toFixed(2)}` : '') },
                  { key: 'action', header: '', cell: (e) => <ResolveHeld entry={e} /> },
                ]}
              />
            )}
          </Section>
          <Section
            title={`Unallocated expense categories (${x.unallocated.length})`}
            description="Approved expense records whose category matches no account. Choose the account once: what is there now moves across, and later expenses of that category post there directly."
          >
            {x.unallocated.length === 0 ? (
              <EmptyState title="Nothing unallocated" description="Every expense category posts to an account." />
            ) : (
              <LedgerTable
                caption="Unallocated expense categories"
                rows={x.unallocated}
                rowKey={(u) => u.category}
                columns={[
                  { key: 'category', header: 'Category', cell: (u) => u.category },
                  { key: 'count', header: 'Lines', align: 'right', cell: (u) => u.count },
                  { key: 'amount', header: 'Amount', align: 'right', cell: (u) => ghs(u.amount) },
                  { key: 'action', header: '', cell: (u) => <Reclassify item={u} /> },
                ]}
              />
            )}
          </Section>
          <Section
            title="Stock in transit"
            description="Stock dispatched on transfers and not yet received. It clears as transfers are received; a balance that stays may be a shortfall to write off with a journal."
          >
            <p className="px-5 py-4 text-lg font-semibold tabular text-ink">{ghs(x.inTransit)}</p>
          </Section>
        </div>
      )}
    </>
  );
}

function ResolveHeld({ entry }: { entry: JournalEntryDto }) {
  const act = useRunAndRefresh();
  const [unitCost, setUnitCost] = useState('');
  const post = () =>
    void act(
      () => api.post(`/ledger/journals/${entry.id}/resolve`, entry.heldReason === 'missing_cost' ? { unitCost } : {}),
      `${entry.number} posted`,
    );
  if (entry.heldReason === 'missing_cost') {
    return (
      <div className="flex items-center justify-end gap-2">
        <Input
          aria-label={`Unit cost for ${entry.number}`}
          inputMode="decimal"
          placeholder="Unit cost (GHS)"
          className="w-36 text-right"
          value={unitCost}
          onChange={(e) => setUnitCost(e.target.value)}
        />
        <Button size="sm" disabled={!unitCost} onClick={post}>
          Post
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center justify-end gap-2">
      <Button size="sm" variant="secondary" asChild>
        <Link to={`/accounting/settings?currency=${entry.currency}&date=${entry.date}`}>Add rate</Link>
      </Button>
      <Button size="sm" onClick={post}>
        Try again
      </Button>
    </div>
  );
}

function Reclassify({ item }: { item: UnallocatedExpenseDto }) {
  const act = useRunAndRefresh();
  const accounts = useLedgerAccountOptions();
  const [accountId, setAccountId] = useState('');
  return (
    <div className="flex items-center justify-end gap-2">
      <NativeSelect aria-label={`Account for ${item.category}`} value={accountId} onChange={(e) => setAccountId(e.target.value)} className="min-w-[220px]">
        <option value="">Choose an account</option>
        {(accounts.data ?? [])
          .filter((a) => a.type === 'expense' || a.type === 'income')
          .map((a) => (
            <option key={a.id} value={a.id}>
              {accountLabel(a)}
            </option>
          ))}
      </NativeSelect>
      <Button
        size="sm"
        disabled={!accountId}
        onClick={() => void act(() => api.post('/ledger/exceptions/reclassify', { category: item.category, accountId }), `"${item.category}" reclassified`)}
      >
        Move
      </Button>
    </div>
  );
}

// ── Settings and exchange rates ────────────────────────────────────────────────

export function LedgerSettingsPage() {
  const settings = useLedgerSettings();
  const accounts = useLedgerAccountOptions();
  const rates = useFxRates();
  const act = useRunAndRefresh();
  const params = new URLSearchParams(window.location.search);

  const [start, setStart] = useState('');
  const [methods, setMethods] = useState<Record<PaymentMethod, string> | null>(null);
  const [taxRate, setTaxRate] = useState('');
  const [yearStart, setYearStart] = useState(1);
  const [lock, setLock] = useState('');
  const [lockReason, setLockReason] = useState('');
  const [confirmLock, setConfirmLock] = useState(false);
  useEffect(() => {
    if (settings.data) {
      setStart(settings.data.booksStartDate);
      setMethods(settings.data.methodAccounts);
      setTaxRate(String(Number(settings.data.corporateTaxRate)));
      setYearStart(settings.data.financialYearStartMonth);
      setLock(settings.data.lockedUntil ?? '');
      setLockReason('');
    }
  }, [settings.data]);
  const lockedUntil = settings.data?.lockedUntil ?? null;
  const reopening = Boolean(lockedUntil && (!lock || lock < lockedUntil));

  const [rate, setRate] = useState<{ currency: LedgerForeignCurrency; date: string; rate: string }>({
    currency: (LEDGER_FOREIGN_CURRENCIES as readonly string[]).includes(params.get('currency') ?? '')
      ? (params.get('currency') as LedgerForeignCurrency)
      : 'USD',
    date: params.get('date') ?? todayIso(),
    rate: '',
  });

  const bankAccounts = (accounts.data ?? []).filter((a) => a.group === 'bank_cash');

  return (
    <>
      <PageHeader title="Accounting Settings" description="When the books start, where each payment method's money goes, and the exchange rates used to convert foreign-currency records." />
      {settings.isError ? (
        <ErrorState message={errorMessage(settings.error)} onRetry={() => void settings.refetch()} />
      ) : !settings.data || !methods ? (
        <Skeleton className="h-40 w-full rounded-3xl" />
      ) : (
        <div className="space-y-5">
          <Section
            title="Books"
            description="Records dated before the start date are not posted: the opening balances stand for them. The date locks once anything is in the books."
          >
            <div className="grid gap-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="books-start">Books start</Label>
                <Input id="books-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
                <span className="text-xs text-ink-muted">
                  {settings.data.hasOpeningBalances ? 'Opening balances are posted.' : (
                    <>
                      No opening balances yet. Enter them from{' '}
                      <Link to="/accounting/journals" className="text-accent hover:underline">
                        Journals
                      </Link>
                      .
                    </>
                  )}
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="year-start">Financial year starts in</Label>
                <NativeSelect id="year-start" value={yearStart} onChange={(e) => setYearStart(Number(e.target.value))}>
                  {MONTH_NAMES.map((name, i) => (
                    <option key={name} value={i + 1}>
                      {name}
                    </option>
                  ))}
                </NativeSelect>
                <span className="text-xs text-ink-muted">Profit for the year runs from here; earlier years roll into Retained earnings.</span>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="tax-rate">Corporate tax rate (%)</Label>
                <Input id="tax-rate" inputMode="decimal" className="w-28 text-right" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
                <span className="text-xs text-ink-muted">Used only to estimate tax on the Income Statement until a provision is posted.</span>
              </div>
              {PAYMENT_METHODS.map((m) => (
                <div key={m} className="flex flex-col gap-1">
                  <Label htmlFor={`method-${m}`}>{PAYMENT_METHOD_LABELS[m]} goes to</Label>
                  <NativeSelect id={`method-${m}`} value={methods[m]} onChange={(e) => setMethods({ ...methods, [m]: e.target.value })}>
                    {bankAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {accountLabel(a)}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              ))}
            </div>
            <div className="flex justify-end border-t border-border/70 px-5 py-3">
              <Button
                onClick={() =>
                  void act(
                    () =>
                      api.put('/ledger/settings', {
                        booksStartDate: start,
                        methodAccounts: methods,
                        corporateTaxRate: taxRate,
                        financialYearStartMonth: yearStart,
                      }),
                    'Settings saved',
                  )
                }
              >
                Save settings
              </Button>
            </div>
          </Section>
          <Section
            title="Lock date"
            description="Once a period is finished and its statements issued, lock it: nothing can then be posted on or before the date. A sale or payment recorded later for a locked date goes into the books on the first open day."
          >
            <div className="flex flex-wrap items-end gap-3 px-5 py-4">
              <div className="flex flex-col gap-1">
                <Label htmlFor="lock-date">Books locked up to</Label>
                <Input id="lock-date" type="date" value={lock} max={todayIso()} onChange={(e) => setLock(e.target.value)} />
              </div>
              {reopening && (
                <div className="flex min-w-[260px] flex-1 flex-col gap-1">
                  <Label htmlFor="lock-reason">Why is the period being reopened?</Label>
                  <Input id="lock-reason" value={lockReason} onChange={(e) => setLockReason(e.target.value)} />
                </div>
              )}
              {lockedUntil && (
                <Button variant="secondary" onClick={() => setLock('')}>
                  Unlock all
                </Button>
              )}
              <Button disabled={lock === (lockedUntil ?? '') || (reopening && !lockReason.trim())} onClick={() => setConfirmLock(true)}>
                {reopening ? 'Reopen' : 'Lock'}
              </Button>
            </div>
            <p className="border-t border-border/70 px-5 py-3 text-xs text-ink-muted">
              {lockedUntil ? `The books are locked up to ${formatDate(lockedUntil)}.` : 'No period is locked.'} Every change is kept in the audit log.
            </p>
            <ConfirmDialog
              open={confirmLock}
              onOpenChange={setConfirmLock}
              title={reopening ? 'Reopen a locked period?' : `Lock the books up to ${lock ? formatDate(lock) : ''}?`}
              description={
                reopening
                  ? 'Entries can then be posted again on dates that were locked, which can change statements already issued.'
                  : 'Nothing can then be posted on or before this date, by anyone. You can reopen it later, with a reason.'
              }
              confirmLabel={reopening ? 'Reopen' : 'Lock'}
              destructive={reopening}
              onConfirm={async () => {
                const done = await act(
                  () => api.put('/ledger/settings/lock', { lockedUntil: lock || null, reason: lockReason || undefined }),
                  reopening ? 'Period reopened' : 'Books locked',
                );
                if (done.ok) setConfirmLock(false);
              }}
            />
          </Section>
          <Section
            title="Exchange rates"
            description="Cedis for one unit of the currency. A record uses the latest rate on or before its date, up to 31 days old; without one it is held."
          >
            <form
              className="flex flex-wrap items-end gap-3 px-5 py-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const done = await act(() => api.post('/ledger/fx-rates', rate), `${rate.currency} rate saved`);
                if (done.ok) setRate((r) => ({ ...r, rate: '' }));
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor="fx-currency">Currency</Label>
                <NativeSelect id="fx-currency" value={rate.currency} onChange={(e) => setRate({ ...rate, currency: e.target.value as LedgerForeignCurrency })}>
                  {LEDGER_FOREIGN_CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="fx-date">Date</Label>
                <Input id="fx-date" type="date" value={rate.date} onChange={(e) => setRate({ ...rate, date: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="fx-rate">Cedis per unit</Label>
                <Input id="fx-rate" inputMode="decimal" className="w-36 text-right" value={rate.rate} onChange={(e) => setRate({ ...rate, rate: e.target.value })} />
              </div>
              <Button type="submit" disabled={!rate.rate}>
                Save rate
              </Button>
            </form>
            {(rates.data ?? []).length > 0 && (
              <LedgerTable
                caption="Exchange rates"
                rows={rates.data ?? []}
                rowKey={(r) => r.id}
                columns={[
                  { key: 'date', header: 'Date', cell: (r) => formatDate(r.date) },
                  { key: 'currency', header: 'Currency', cell: (r) => r.currency },
                  { key: 'rate', header: 'Cedis per unit', align: 'right', cell: (r) => Number(r.rate).toString() },
                  {
                    key: 'remove',
                    header: '',
                    align: 'right',
                    cell: (r) => (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove the ${r.currency} rate for ${formatDate(r.date)}`}
                        onClick={() => void act(() => api.delete(`/ledger/fx-rates/${r.id}`), 'Rate removed')}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    ),
                  },
                ]}
              />
            )}
          </Section>
          <Section
            title="Expense categories"
            description="The list staff choose from when recording an expense, the account each one posts to, and the extra details it asks for. Changing an account affects records approved from now on."
          >
            <ExpenseCategoriesSection />
          </Section>
        </div>
      )}
    </>
  );
}
