import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, FileText, Mail } from 'lucide-react';
import {
  AGEING_BUCKET_LABELS,
  AGEING_BUCKETS,
  type AgeingDetailDto,
  type AgeingDto,
  type PartyKind,
  type PartyStatementDto,
} from '@tsm/shared';
import { FormDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { api, buildQuery, errorMessage } from '@/lib/api';
import { downloadReportExcel } from '@/lib/exportExcel';
import { formatDate, todayIso } from '@/lib/format';
import { qk } from '@/lib/queryKeys';
import { ExportActions } from './ExportActions';
import { FilterField, Loading, useReportParams } from './LedgerReportPages';
import { LedgerTable } from './LedgerTable';
import { ghs, inCurrency, useLedgerParties } from './ledgerData';

const KIND_TEXT: Record<PartyKind, { title: string; party: string; parties: string; account: string; description: string }> = {
  client: {
    title: 'Aged Receivables',
    party: 'Client',
    parties: 'clients',
    account: 'Receivables',
    description: 'What each client owes, by how long it has been overdue. Worked out from the books, so opening balances and journals are included.',
  },
  supplier: {
    title: 'Aged Payables',
    party: 'Supplier',
    parties: 'suppliers',
    account: 'Payables',
    description: 'What is owed to each supplier, by how long their bills have been overdue. Goods received but not yet billed are shown on their own.',
  },
};

export function Checks({ checks }: { checks: { label: string; ok: boolean; detail: string }[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {checks.map((c) => (
        <li key={c.label} className="flex items-start gap-2">
          {c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />}
          <span>
            <span className="font-medium">{c.label}</span>
            {!c.ok && <span className="sr-only"> (does not agree)</span>}
            <span className="text-ink-muted">. {c.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function AgeingPage({ kind }: { kind: PartyKind }) {
  const text = KIND_TEXT[kind];
  const [p, set] = useReportParams(['asAt'] as const);
  const asAt = p.asAt || todayIso();
  const [detail, setDetail] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...qk.ledger, 'ageing', kind, asAt],
    queryFn: ({ signal }) => api.get<AgeingDto>(`/ledger/ageing/${kind}`, { asAt }, signal),
  });
  const a = query.data;

  const exportExcel = () => {
    if (!a) return;
    void downloadReportExcel(`${text.title.toLowerCase().replace(/ /g, '-')}-${asAt}`, [
      [text.title],
      [`As at ${formatDate(asAt)}`],
      [],
      [text.party, ...AGEING_BUCKETS.map((b) => AGEING_BUCKET_LABELS[b]), a.otherLabel, 'Total'],
      ...a.rows.map((r) => [r.partyName, ...AGEING_BUCKETS.map((b) => Number(r.buckets[b]) || null), Number(r.other) || null, Number(r.total)]),
      ['Total', ...AGEING_BUCKETS.map((b) => Number(a.totals.buckets[b])), Number(a.totals.other), Number(a.totals.total)],
    ], { widths: [36, 14, 14, 14, 14, 14, 16, 16], boldRows: (row, i) => i === 3 || row[0] === 'Total' });
  };

  const amount = (v: string) => (Number(v) ? ghs(v, { brackets: true }) : '');

  return (
    <>
      <PageHeader
        title={text.title}
        description={text.description}
        actions={a && <ExportActions pdfPath={`/ledger/ageing/${kind}/pdf${buildQuery({ asAt })}`} filename={`${text.title.replace(/ /g, '-')}-${asAt}`} onExcel={exportExcel} />}
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <FilterField id="ageing-at" label="As at">
          <Input id="ageing-at" type="date" value={asAt} onChange={(e) => set('asAt', e.target.value)} />
        </FilterField>
      </div>
      <Card className="overflow-hidden">
        {query.isError ? (
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : !a ? (
          <Loading />
        ) : a.rows.length === 0 ? (
          <EmptyState title={`Nothing owing ${kind === 'client' ? 'by clients' : 'to suppliers'}`} description={`${text.account} is clear on ${formatDate(asAt)}.`} />
        ) : (
          <LedgerTable
            caption={text.title}
            rows={a.rows}
            rowKey={(r) => r.partyId || 'none'}
            columns={[
              {
                key: 'party',
                header: text.party,
                cell: (r) =>
                  r.partyId ? (
                    <button type="button" className="text-left font-medium text-accent hover:underline" onClick={() => setDetail(r.partyId)}>
                      {r.partyName}
                    </button>
                  ) : (
                    <span className="text-ink-muted">{r.partyName}</span>
                  ),
              },
              ...AGEING_BUCKETS.map((b) => ({
                key: b,
                header: AGEING_BUCKET_LABELS[b],
                align: 'right' as const,
                cell: (r: AgeingDto['rows'][number]) => <span className={b === 'd61_90' || b === 'over_90' ? 'text-danger' : undefined}>{amount(r.buckets[b])}</span>,
              })),
              { key: 'other', header: a.otherLabel, align: 'right', cell: (r) => amount(r.other) },
              { key: 'total', header: 'Total', align: 'right', cell: (r) => <strong>{ghs(r.total, { brackets: true })}</strong> },
            ]}
            footer={[['Total', ...AGEING_BUCKETS.map((b) => ghs(a.totals.buckets[b], { brackets: true })), ghs(a.totals.other, { brackets: true }), ghs(a.totals.total, { brackets: true })]]}
          />
        )}
      </Card>
      {a && (
        <div className="mt-4 space-y-3">
          <Checks checks={a.checks} />
          {a.notes.map((n) => (
            <p key={n} className="text-xs text-ink-subtle">
              {n}
            </p>
          ))}
        </div>
      )}
      <AgeingDetailDialog kind={kind} partyId={detail} asAt={asAt} onClose={() => setDetail(null)} />
    </>
  );
}

function AgeingDetailDialog({ kind, partyId, asAt, onClose }: { kind: PartyKind; partyId: string | null; asAt: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const query = useQuery({
    queryKey: [...qk.ledger, 'ageing', kind, 'detail', partyId, asAt],
    queryFn: ({ signal }) => api.get<AgeingDetailDto>(`/ledger/ageing/${kind}/${partyId}`, { asAt }, signal),
    enabled: Boolean(partyId),
  });
  const terms = useQuery({
    queryKey: [...qk.ledger, 'terms', kind, partyId],
    queryFn: ({ signal }) => api.get<{ days: number }>(`/ledger/terms/${kind}/${partyId}`, undefined, signal),
    enabled: Boolean(partyId),
  });
  const [days, setDays] = useState('');
  useEffect(() => setDays(terms.data ? String(terms.data.days) : ''), [terms.data]);
  const d = query.data;
  const yearStart = `${asAt.slice(0, 4)}-01-01`;

  const saveTerms = async () => {
    try {
      await run(() => api.put(`/ledger/terms/${kind}/${partyId}`, { days }), { success: 'Payment terms saved' });
      void queryClient.invalidateQueries({ queryKey: qk.ledger });
    } catch {
      // The error dialog already explained the failure.
    }
  };

  return (
    <FormDialog open={Boolean(partyId)} onOpenChange={(o) => !o && onClose()} isDirty={false} size="xl" title={d ? `${d.partyName} on ${formatDate(asAt)}` : 'Loading…'}>
      <DialogBody>
        {query.isError ? (
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : !d ? (
          <Loading />
        ) : (
          <div className="space-y-4">
            {d.documents.length ? (
              <LedgerTable
                caption={kind === 'client' ? 'Sales with money owing' : 'Bills with money owing'}
                rows={d.documents}
                rowKey={(x) => x.id}
                columns={[
                  {
                    key: 'number',
                    header: kind === 'client' ? 'Sale' : 'Bill',
                    // Sales pages may be closed to the Account Officer, so only bills link.
                    cell: (x) =>
                      kind === 'supplier' ? (
                        <Link to={`/accounting/bills?open=${x.id}`} className="font-medium text-accent hover:underline">
                          {x.number}
                          {x.reference ? ` (invoice ${x.reference})` : ''}
                        </Link>
                      ) : (
                        <span className="font-medium">{x.number}</span>
                      ),
                  },
                  { key: 'date', header: 'Date', cell: (x) => formatDate(x.date) },
                  { key: 'due', header: 'Due', cell: (x) => formatDate(x.dueDate) },
                  { key: 'late', header: 'Days overdue', align: 'right', cell: (x) => (x.daysOverdue ? <span className="text-danger">{x.daysOverdue}</span> : '—') },
                  { key: 'balance', header: 'Owing', align: 'right', cell: (x) => inCurrency(x.balance, x.currency) },
                  { key: 'base', header: 'In cedis', align: 'right', cell: (x) => ghs(x.baseBalance) },
                ]}
              />
            ) : (
              <p className="text-sm text-ink-muted">No {kind === 'client' ? 'sale' : 'bill'} has money owing.</p>
            )}
            <div className="flex flex-wrap justify-end gap-6 text-sm tabular">
              {Number(d.other) !== 0 && (
                <span>
                  {kind === 'client' ? 'Opening balance & other' : 'Not billed & other'}: <strong>{ghs(d.other, { brackets: true })}</strong>
                </span>
              )}
              <span>
                Total in the books: <strong>{ghs(d.total, { brackets: true })}</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border pt-4">
              <div className="flex items-end gap-2">
                <FilterField id="terms-days" label="Payment terms (days)">
                  <Input id="terms-days" inputMode="numeric" className="w-28" value={days} onChange={(e) => setDays(e.target.value)} />
                </FilterField>
                <Button variant="secondary" onClick={() => void saveTerms()} disabled={!terms.data || String(terms.data.days) === days}>
                  Save terms
                </Button>
              </div>
              <Button variant="secondary" asChild>
                <Link to={`/accounting/statements-of-account?kind=${kind}&party=${partyId}&from=${yearStart}&to=${asAt}`}>
                  <FileText aria-hidden /> Statement
                </Link>
              </Button>
            </div>
          </div>
        )}
      </DialogBody>
    </FormDialog>
  );
}

// ── Statements of account ─────────────────────────────────────────────────────

export function PartyStatementPage() {
  const [p, set] = useReportParams(['kind', 'party', 'from', 'to'] as const);
  const kind: PartyKind = p.kind === 'supplier' ? 'supplier' : 'client';
  const to = p.to || todayIso();
  const from = p.from || `${to.slice(0, 4)}-01-01`;
  const parties = useLedgerParties();
  const [emailing, setEmailing] = useState(false);
  const query = useQuery({
    queryKey: [...qk.ledger, 'party-statement', kind, p.party, from, to],
    queryFn: ({ signal }) => api.get<PartyStatementDto>('/ledger/party-statement', { kind, partyId: p.party, dateFrom: from, dateTo: to }, signal),
    enabled: Boolean(p.party),
  });
  const s = query.data;
  const list = kind === 'client' ? (parties.data?.clients ?? []) : (parties.data?.suppliers ?? []);
  const qs = buildQuery({ kind, partyId: p.party, dateFrom: from, dateTo: to });
  const money = (v: string) => (Number(v) ? inCurrency(v, s?.currency ?? 'GHS') : '');

  return (
    <>
      <PageHeader
        title="Statements of Account"
        description="Every charge and payment for one client or supplier over a period, with a running balance and how long the balance has been owing. Print it, save it as PDF, or email it to the client."
        actions={
          s && (
            <div className="flex flex-wrap gap-2">
              <ExportActions pdfPath={`/ledger/party-statement/pdf${qs}`} filename={`Statement-${s.party.code}-${to}`} />
              <Button variant="secondary" onClick={() => setEmailing(true)}>
                <Mail aria-hidden /> Email
              </Button>
            </div>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        <FilterField id="st-kind" label="For a">
          <NativeSelect
            id="st-kind"
            value={kind}
            onChange={(e) => {
              set('party', '');
              set('kind', e.target.value);
            }}
          >
            <option value="client">Client</option>
            <option value="supplier">Supplier</option>
          </NativeSelect>
        </FilterField>
        <FilterField id="st-party" label={kind === 'client' ? 'Client' : 'Supplier'}>
          <NativeSelect id="st-party" value={p.party} onChange={(e) => set('party', e.target.value)} className="min-w-64">
            <option value="">Choose</option>
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </NativeSelect>
        </FilterField>
        <FilterField id="st-from" label="From">
          <Input id="st-from" type="date" value={from} onChange={(e) => set('from', e.target.value)} />
        </FilterField>
        <FilterField id="st-to" label="To">
          <Input id="st-to" type="date" value={to} onChange={(e) => set('to', e.target.value)} />
        </FilterField>
      </div>
      <Card className="overflow-hidden">
        {!p.party ? (
          <EmptyState title={`Choose a ${kind}`} description="The statement shows here." />
        ) : query.isError ? (
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : !s ? (
          <Loading />
        ) : (
          <>
            <LedgerTable
              caption={`Statement for ${s.party.name}`}
              rows={[
                { key: 'opening', date: from, number: '', memo: 'Balance brought forward', charge: '0', credit: '0', balance: s.opening, entryId: null as string | null },
                ...s.lines.map((l, i) => ({ key: `${l.entryId}-${i}`, date: l.date, number: l.number, memo: l.reference && !l.memo.includes(l.reference) ? `${l.memo} (${l.reference})` : l.memo, charge: l.charge, credit: l.credit, balance: l.balance, entryId: l.entryId as string | null })),
              ]}
              rowKey={(r) => r.key}
              rowClassName={(r) => (r.key === 'opening' ? 'font-medium' : undefined)}
              columns={[
                { key: 'date', header: 'Date', cell: (r) => formatDate(r.date) },
                {
                  key: 'number',
                  header: 'Number',
                  cell: (r) =>
                    r.entryId ? (
                      <Link to={`/accounting/journals?open=${r.entryId}`} className="text-accent hover:underline">
                        {r.number}
                      </Link>
                    ) : null,
                },
                { key: 'memo', header: 'Details', cell: (r) => r.memo },
                { key: 'charge', header: kind === 'client' ? 'Charges' : 'Billed', align: 'right', cell: (r) => money(r.charge) },
                { key: 'credit', header: kind === 'client' ? 'Payments' : 'Paid', align: 'right', cell: (r) => money(r.credit) },
                { key: 'balance', header: 'Balance', align: 'right', cell: (r) => inCurrency(r.balance, s.currency) },
              ]}
              footer={[['', '', kind === 'client' ? 'Amount due' : 'Balance owed', '', '', inCurrency(s.closing, s.currency)]]}
            />
            <div className="grid grid-cols-2 gap-3 border-t border-border p-4 text-sm sm:grid-cols-6">
              {AGEING_BUCKETS.map((b) => (
                <div key={b}>
                  <div className="text-xs text-ink-subtle">{AGEING_BUCKET_LABELS[b]}</div>
                  <div className="tabular font-medium">{inCurrency(s.ageing[b], s.currency)}</div>
                </div>
              ))}
              <div>
                <div className="text-xs text-ink-subtle">{kind === 'client' ? 'Opening & other' : 'Not billed & other'}</div>
                <div className="tabular font-medium">{inCurrency(s.ageing.other, s.currency)}</div>
              </div>
            </div>
          </>
        )}
      </Card>
      {s && <EmailStatementDialog open={emailing} onClose={() => setEmailing(false)} statement={s} />}
    </>
  );
}

function EmailStatementDialog({ open, onClose, statement }: { open: boolean; onClose: () => void; statement: PartyStatementDto }) {
  const { run } = useOperation();
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (open) {
      setTo(statement.party.email ?? '');
      setMessage('');
    }
  }, [open, statement.party.email]);
  const send = async () => {
    try {
      await run(
        () =>
          api.post('/ledger/party-statement/email', {
            kind: statement.kind,
            partyId: statement.party.id,
            dateFrom: statement.dateFrom,
            dateTo: statement.dateTo,
            to,
            message,
          }),
        { success: `Statement sent to ${to}` },
      );
      onClose();
    } catch {
      // The error dialog already explained the failure.
    }
  };
  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} isDirty={Boolean(message)} size="md" title={`Email the statement to ${statement.party.name}`}>
      <DialogBody>
        <FormGrid>
          <Field label="To" required className="sm:col-span-2">
            <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label="Message" hint="Leave empty for the standard wording. The statement is attached as a PDF." className="sm:col-span-2">
            <Textarea rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
        </FormGrid>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button onClick={() => void send()} disabled={!to}>
          <Mail aria-hidden /> Send
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}
