import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { AlertTriangle, BookOpenCheck, CheckCircle2, Download, FileSpreadsheet, Mail, Pencil, Plus, RefreshCw, Trash2, Undo2, Wallet } from 'lucide-react';
import {
  PAYROLL_ITEM_KIND_LABELS,
  PAYROLL_ITEM_KINDS,
  PAYROLL_PAYMENT_KIND_LABELS,
  PAYROLL_RUN_STATUS_LABELS,
  PAY_METHOD_LABELS,
  type PayeAnnualDto,
  type PayrollItemInput,
  type PayrollItemKind,
  type PayrollLineDto,
  type PayrollNextRunDto,
  type PayrollOwedDto,
  type PayrollPaymentKind,
  type PayrollRates,
  type PayrollRatesDto,
  type PayrollRatesInputShape,
  type PayrollRunDto,
  type PayrollRunListItemDto,
  type PayrollRunStatus,
} from '@tsm/shared';
import { ConfirmDialog, FormDialog, ReasonDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { reportFailure, useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, downloadFile, errorMessage } from '@/lib/api';
import { downloadRowsExcel } from '@/lib/exportExcel';
import { formatDate, formatDateTime, todayIso } from '@/lib/format';
import { qk } from '@/lib/queryKeys';
import { Tick, monthLabel, payrollKey } from './EmployeesPages';
import { ExportActions } from './ExportActions';
import { FilterField, Loading, useReportParams } from './LedgerReportPages';
import { LedgerTable } from './LedgerTable';
import { accountLabel, ghs, useBankAccountOptions } from './ledgerData';

const refresh = (queryClient: ReturnType<typeof useQueryClient>) => void queryClient.invalidateQueries({ queryKey: qk.ledger });
const n = (v: string | number | null | undefined) => Number(v ?? 0);
const lastDayOf = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

function StatusBadge({ status }: { status: PayrollRunStatus }) {
  return <Badge tone={status === 'paid' ? 'success' : status === 'approved' ? 'info' : 'warning'}>{PAYROLL_RUN_STATUS_LABELS[status]}</Badge>;
}

// ── Payroll page: runs, rates, year end ──────────────────────────────────────

export function PayrollPage() {
  const [p, set] = useReportParams(['tab'] as const);
  const tab = p.tab || 'runs';
  return (
    <>
      <PageHeader
        title="Payroll"
        description="Each month: start the run, enter overtime, bonuses and unpaid leave, check, approve, then pay the salaries, PAYE, SSNIT and Tier 2. Approving posts the salaries journal by branch."
      />
      <Tabs value={tab} onValueChange={(v) => set('tab', v === 'runs' ? '' : v)}>
        <TabsList className="mb-4">
          <TabsTrigger value="runs">Monthly runs</TabsTrigger>
          <TabsTrigger value="rates">PAYE and SSNIT rates</TabsTrigger>
          <TabsTrigger value="year">Year-end PAYE</TabsTrigger>
        </TabsList>
        <TabsContent value="runs">
          <Runs />
        </TabsContent>
        <TabsContent value="rates">
          <Rates />
        </TabsContent>
        <TabsContent value="year">
          <YearEnd />
        </TabsContent>
      </Tabs>
    </>
  );
}

function Runs() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const next = useQuery({ queryKey: [...payrollKey, 'next'], queryFn: ({ signal }) => api.get<PayrollNextRunDto>('/ledger/payroll/next', undefined, signal) });
  const runs = useQuery({ queryKey: [...payrollKey, 'runs'], queryFn: ({ signal }) => api.get<PayrollRunListItemDto[]>('/ledger/payroll/runs', undefined, signal) });
  const [month, setMonth] = useState('');
  const [payDate, setPayDate] = useState('');
  const [workingDays, setWorkingDays] = useState('22');
  const first = runs.data?.length === 0;
  const m = month || next.data?.month || '';
  useEffect(() => {
    if (m && !payDate) setPayDate(lastDayOf(m));
  }, [m, payDate]);

  return (
    <>
      <Card className="mb-6 p-5">
        <h2 className="mb-3 text-base font-semibold">Start a month</h2>
        {next.isError ? (
          <ErrorState message={errorMessage(next.error)} onRetry={() => void next.refetch()} />
        ) : !next.data ? (
          <Loading />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <FilterField id="pr-month" label="Month">
                <Input id="pr-month" type="month" value={m} disabled={!first} onChange={(e) => (setMonth(e.target.value), setPayDate(lastDayOf(e.target.value)))} />
              </FilterField>
              <FilterField id="pr-paydate" label="Pay date">
                <Input id="pr-paydate" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
              </FilterField>
              <FilterField id="pr-days" label="Working days">
                <Input id="pr-days" inputMode="numeric" className="w-24" value={workingDays} onChange={(e) => setWorkingDays(e.target.value.replace(/\D/g, ''))} />
              </FilterField>
              <Button
                disabled={Boolean(next.data.blockedBy) || !m || !payDate}
                onClick={async () => {
                  try {
                    const created = await run(() => api.post<{ id: string }>('/ledger/payroll/runs', { month: m, payDate, workingDays: Number(workingDays) || 22 }), {
                      success: `Payroll for ${monthLabel(m)} started`,
                    });
                    refresh(queryClient);
                    if (created) void navigate(`/accounting/payroll/${created.id}`);
                  } catch {
                    // The error dialog already explained the failure.
                  }
                }}
              >
                <Plus aria-hidden /> Start {m ? monthLabel(m) : 'run'}
              </Button>
            </div>
            {next.data.blockedBy ? (
              <p className="text-sm text-warning">{next.data.blockedBy}</p>
            ) : (
              <p className="text-sm text-ink-muted">
                {next.data.activeEmployees} {next.data.activeEmployees === 1 ? 'employee' : 'employees'} on the payroll. Worked out with the rates from {formatDate(next.data.ratesFrom!)}.
                {first ? ' This is the first run, so you can choose the month. After it, months go in order.' : ''} Working days are used for unpaid leave.
              </p>
            )}
          </div>
        )}
      </Card>
      <Card className="overflow-hidden">
        {runs.isError ? (
          <ErrorState message={errorMessage(runs.error)} onRetry={() => void runs.refetch()} />
        ) : !runs.data ? (
          <Loading />
        ) : runs.data.length === 0 ? (
          <EmptyState title="No payroll run yet" description="Add your employees first, then start the month above." />
        ) : (
          <LedgerTable
            caption="Payroll runs"
            rows={runs.data}
            rowKey={(r) => r.id}
            columns={[
              {
                key: 'm',
                header: 'Month',
                cell: (r) => (
                  <Link to={`/accounting/payroll/${r.id}`} className="text-accent hover:underline">
                    {monthLabel(r.month)}
                    <span className="block text-xs text-ink-muted">{r.number}</span>
                  </Link>
                ),
              },
              { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
              { key: 'e', header: 'Employees', align: 'right', cell: (r) => r.employees },
              { key: 'g', header: 'Gross pay', align: 'right', cell: (r) => ghs(r.gross) },
              { key: 'p', header: 'PAYE', align: 'right', cell: (r) => ghs(r.paye) },
              { key: 'n', header: 'Net pay', align: 'right', cell: (r) => ghs(r.net) },
              { key: 'o', header: 'Still to pay', align: 'right', cell: (r) => (n(r.outstanding) ? ghs(r.outstanding) : '—') },
              {
                key: 'j',
                header: 'Journal',
                cell: (r) =>
                  r.entryId ? (
                    <Link to={`/accounting/journals?open=${r.entryId}`} className="inline-flex items-center gap-1 text-accent hover:underline">
                      <BookOpenCheck className="size-4" aria-hidden /> {r.entryNumber}
                    </Link>
                  ) : (
                    '—'
                  ),
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}

// ── One run ──────────────────────────────────────────────────────────────────

export function PayrollRunPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const query = useQuery({ queryKey: [...payrollKey, 'run', id], queryFn: ({ signal }) => api.get<PayrollRunDto>(`/ledger/payroll/runs/${id}`, undefined, signal) });
  const [line, setLine] = useState<PayrollLineDto | null>(null);
  const [confirm, setConfirm] = useState<'approve' | 'delete' | 'emailAll' | null>(null);
  const [reopen, setReopen] = useState(false);
  const [pay, setPay] = useState<PayrollOwedDto | null>(null);
  const [settings, setSettings] = useState(false);
  const r = query.data;

  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!r) return <Loading />;
  const flagged = r.lines.filter((l) => l.flags.length);
  const blocking = r.lines.filter((l) => l.blocking);
  const act = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await run(fn, { success });
      refresh(queryClient);
    } catch {
      // The error dialog already explained the failure.
    }
  };

  const actions = (
    <div className="flex flex-wrap gap-2">
            {r.canEdit && (
              <>
                <Button variant="secondary" onClick={() => setSettings(true)}>
                  <Pencil aria-hidden /> Pay date & days
                </Button>
                <Button variant="secondary" onClick={() => void act(() => api.post(`/ledger/payroll/runs/${r.id}/refresh`), 'Run brought up to date')}>
                  <RefreshCw aria-hidden /> Update from employee records
                </Button>
                <Button disabled={blocking.length > 0} onClick={() => setConfirm('approve')}>
                  <CheckCircle2 aria-hidden /> Approve
                </Button>
              </>
            )}
            {r.canReopen && (
              <Button variant="secondary" onClick={() => setReopen(true)}>
                <Undo2 aria-hidden /> Reopen
              </Button>
            )}
            {r.status !== 'draft' && (
              <Button variant="secondary" onClick={() => setConfirm('emailAll')}>
                <Mail aria-hidden /> Email payslips
              </Button>
            )}
            {r.canDelete && (
              <Button variant="ghost" onClick={() => setConfirm('delete')}>
                <Trash2 aria-hidden /> Delete
              </Button>
            )}
    </div>
  );

  return (
    <>
      <PageHeader
        title={`Payroll — ${monthLabel(r.month)}`}
        description="Enter this month's overtime, bonuses, unpaid leave and deductions on each person, check the warnings, then approve to post the salaries journal."
        actions={actions}
      />
      <p className="-mt-2 mb-4 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <StatusBadge status={r.status} /> {r.number} · pay date {formatDate(r.payDate)} · {r.workingDays} working days · rates from {formatDate(r.rates.effectiveFrom)}
            {r.approvedAt && ` · approved ${formatDateTime(r.approvedAt)}${r.approvedByName ? ` by ${r.approvedByName}` : ''}`}
            {r.entryId && (
              <Link to={`/accounting/journals?open=${r.entryId}`} className="inline-flex items-center gap-1 text-accent hover:underline">
                <BookOpenCheck className="size-4" aria-hidden /> {r.entryNumber}
              </Link>
            )}
      </p>

      {r.outOfDate && (
        <p className="mb-4 flex items-center gap-2 rounded-2xl bg-warning/10 p-3 text-sm">
          <AlertTriangle className="size-4 text-warning" aria-hidden /> Employee records have changed since this run was built (someone joined or left, or pay or details changed). Press “Update from
          employee records” to bring it up to date. One-off items and unpaid days are kept.
        </p>
      )}
      {flagged.length > 0 && (
        <Card className="mb-4 p-4">
          <h2 className="mb-2 text-sm font-semibold">Check before approving</h2>
          <ul className="space-y-1 text-sm">
            {flagged.map((l) => (
              <li key={l.id} className={l.blocking ? 'text-danger' : undefined}>
                <button type="button" className="font-medium hover:underline" onClick={() => r.canEdit && setLine(l)}>
                  {l.fullName}
                </button>
                : {l.flags.join('; ')}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Gross pay', r.totals.gross],
          ['PAYE', r.totals.paye],
          ['SSNIT (Tier 1 + Tier 2)', String(n(r.totals.tier1) + n(r.totals.tier2))],
          ['Net pay', r.totals.net],
        ].map(([l, v]) => (
          <Card key={l} className="p-4">
            <p className="eyebrow">{l}</p>
            <p className="text-lg font-semibold tabular">{ghs(v)}</p>
          </Card>
        ))}
      </div>

      <Card className="mb-6 overflow-hidden">
        <LedgerTable
          caption="Pay for each employee"
          rows={r.lines}
          rowKey={(l) => l.id}
          rowClassName={(l) => (l.blocking ? 'bg-danger/5' : undefined)}
          columns={[
            {
              key: 'e',
              header: 'Employee',
              cell: (l) => (
                <span>
                  {l.fullName}
                  {l.flags.length > 0 && <AlertTriangle className={`ml-1 inline size-3.5 ${l.blocking ? 'text-danger' : 'text-warning'}`} aria-label={l.flags.join('; ')} />}
                  <span className="block text-xs text-ink-muted">
                    {l.employeeNumber}
                    {l.branchName ? ` · ${l.branchName}` : ''}
                  </span>
                </span>
              ),
            },
            { key: 'b', header: 'Basic', align: 'right', cell: (l) => ghs(l.calc.basicEarned) },
            { key: 'a', header: 'Allowances & extras', align: 'right', cell: (l) => ghs(n(l.calc.gross) - n(l.calc.basicEarned)) },
            { key: 'g', header: 'Gross', align: 'right', cell: (l) => ghs(l.calc.gross) },
            { key: 's', header: 'SSNIT', align: 'right', cell: (l) => ghs(l.calc.employeeSsnit) },
            { key: 'p', header: 'PAYE', align: 'right', cell: (l) => ghs(l.calc.paye) },
            { key: 'd', header: 'Other deductions', align: 'right', cell: (l) => ghs(n(l.calc.loanRepayments) + n(l.calc.deductions)) },
            { key: 'n', header: 'Net pay', align: 'right', cell: (l) => <strong>{ghs(l.calc.net)}</strong> },
            {
              key: 'x',
              header: '',
              align: 'right',
              cell: (l) => (
                <span className="flex justify-end gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setLine(l)}>
                    {r.canEdit ? <Pencil aria-hidden /> : null} {r.canEdit ? 'Edit' : 'View'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Payslip for ${l.fullName}`}
                    onClick={() => void downloadFile(`/ledger/payroll/runs/${r.id}/lines/${l.id}/payslip`, `Payslip-${l.employeeNumber}-${r.month}.pdf`).catch((e) => reportFailure(errorMessage(e)))}
                  >
                    <Download aria-hidden />
                  </Button>
                </span>
              ),
            },
          ]}
          footer={[
            [
              'Total',
              ghs(r.totals.basicEarned),
              ghs(n(r.totals.gross) - n(r.totals.basicEarned)),
              ghs(r.totals.gross),
              ghs(r.totals.employeeSsnit),
              ghs(r.totals.paye),
              ghs(n(r.totals.loanRepayments) + n(r.totals.deductions)),
              ghs(r.totals.net),
              '',
            ],
          ]}
        />
      </Card>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-1 text-base font-semibold">What the company pays</h2>
          <p className="mb-3 text-sm text-ink-muted">
            Employer SSNIT {ghs(r.totals.employerSsnit)} on top of gross pay: cost to the company {ghs(r.totals.employerCost)}. SSNIT Tier 1 {ghs(r.totals.tier1)}, Tier 2{' '}
            {ghs(r.totals.tier2)}.
          </p>
          {r.status === 'draft' ? (
            <p className="text-sm text-ink-muted">Once approved, each amount owed shows here with its due date and a button to record the payment.</p>
          ) : (
            <LedgerTable
              caption="Amounts owed by this run"
              rows={r.owed}
              rowKey={(o) => o.kind}
              columns={[
                { key: 'k', header: 'Owed', cell: (o) => o.label },
                { key: 'd', header: 'Due', cell: (o) => formatDate(o.dueDate) },
                { key: 't', header: 'Amount', align: 'right', cell: (o) => ghs(o.total) },
                { key: 'o', header: 'Still to pay', align: 'right', cell: (o) => (n(o.outstanding) ? ghs(o.outstanding) : <Badge tone="success">Paid</Badge>) },
                {
                  key: 'x',
                  header: '',
                  align: 'right',
                  cell: (o) =>
                    n(o.outstanding) > 0 && (
                      <Button variant="secondary" size="sm" onClick={() => setPay(o)}>
                        <Wallet aria-hidden /> Record payment
                      </Button>
                    ),
                },
              ]}
            />
          )}
          {r.payments.length > 0 && (
            <>
              <h3 className="mb-2 mt-4 text-sm font-semibold">Payments recorded</h3>
              <LedgerTable
                caption="Payments recorded"
                rows={r.payments}
                rowKey={(p) => p.id}
                columns={[
                  { key: 'd', header: 'Date', cell: (p) => formatDate(p.date) },
                  { key: 'k', header: 'For', cell: (p) => PAYROLL_PAYMENT_KIND_LABELS[p.kind] },
                  { key: 'a', header: 'From', cell: (p) => `${p.accountLabel}${p.reference ? ` · ${p.reference}` : ''}` },
                  { key: 'm', header: 'Amount', align: 'right', cell: (p) => ghs(p.amount) },
                  {
                    key: 'x',
                    header: '',
                    align: 'right',
                    cell: (p) => (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Remove this payment"
                        onClick={() => void act(() => api.delete(`/ledger/payroll/runs/${r.id}/payments/${p.id}`), 'Payment removed')}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    ),
                  },
                ]}
              />
            </>
          )}
        </Card>
        <Card className="p-5">
          <h2 className="mb-1 text-base font-semibold">Reports and returns</h2>
          <p className="mb-4 text-sm text-ink-muted">Files to upload to the GRA, SSNIT and bank portals, and the register for the file.</p>
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-medium">Payroll register</p>
              <ExportActions pdfPath={`/ledger/payroll/runs/${r.id}/register/pdf`} filename={`Payroll-register-${r.month}`} onExcel={() => void registerExcel(r)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => void payeExcel(r)}>
                <FileSpreadsheet aria-hidden /> PAYE return (GRA)
              </Button>
              <Button variant="secondary" onClick={() => void ssnitExcel(r)}>
                <FileSpreadsheet aria-hidden /> SSNIT contributions
              </Button>
              <Button variant="secondary" onClick={() => void tier2Excel(r)}>
                <FileSpreadsheet aria-hidden /> Tier 2 schedule
              </Button>
              <Button variant="secondary" onClick={() => void bankExcel(r)}>
                <FileSpreadsheet aria-hidden /> Bank payment list
              </Button>
            </div>
            {r.status === 'draft' && <p className="text-xs text-ink-muted">These are drafts until the run is approved.</p>}
          </div>
        </Card>
      </div>

      {line && <LineDialog run={r} line={line} onClose={() => setLine(null)} />}
      {pay && <PaymentDialog run={r} owed={pay} onClose={() => setPay(null)} />}
      {settings && <RunSettingsDialog run={r} onClose={() => setSettings(false)} />}
      <ConfirmDialog
        open={confirm === 'approve'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Approve payroll for ${monthLabel(r.month)}?`}
        description={`The figures lock and the salaries journal is posted: gross pay ${ghs(r.totals.gross)}, net pay ${ghs(r.totals.net)} for ${r.employees} employees. It can be reopened until a payment is recorded.`}
        confirmLabel="Approve and post"
        onConfirm={() => act(() => api.post(`/ledger/payroll/runs/${r.id}/approve`), `Payroll for ${monthLabel(r.month)} approved`)}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete the ${monthLabel(r.month)} draft?`}
        description="Everything entered on it (overtime, bonuses, unpaid days) is lost. Nothing has been posted."
        confirmLabel="Delete draft"
        destructive
        onConfirm={async () => {
          await act(() => api.delete(`/ledger/payroll/runs/${r.id}`), 'Draft deleted');
          void navigate('/accounting/payroll');
        }}
      />
      <ConfirmDialog
        open={confirm === 'emailAll'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Email payslips?"
        description={`Each employee with an email address who hasn't had this month's payslip gets it from the company email address. ${r.lines.filter((l) => !l.emailedAt && l.email).length} to send, ${r.lines.filter((l) => !l.email).length} with no email address.`}
        confirmLabel="Send"
        onConfirm={async () => {
          try {
            const res = await run(() => api.post<{ sent: number; noEmail: string[]; failed: string[] }>(`/ledger/payroll/runs/${r.id}/email-all`, {}), { success: 'Payslips sent' });
            if (res && (res.failed.length || res.noEmail.length)) {
              reportFailure(
                `${res.sent} sent.${res.noEmail.length ? ` No email address: ${res.noEmail.join(', ')}.` : ''}${res.failed.length ? ` Couldn't send to ${res.failed.join(', ')}; try again.` : ''}`,
              );
            }
            refresh(queryClient);
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
      <ReasonDialog
        open={reopen}
        onOpenChange={setReopen}
        title={`Reopen payroll for ${monthLabel(r.month)}?`}
        description="Its salaries journal is reversed and the run becomes a draft you can change and approve again."
        label="Why"
        confirmLabel="Reopen"
        onConfirm={async (reason) => {
          await act(() => api.post(`/ledger/payroll/runs/${r.id}/reopen`, { reason }), 'Run reopened');
          setReopen(false);
        }}
      />
    </>
  );
}

function RunSettingsDialog({ run: r, onClose }: { run: PayrollRunDto; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [payDate, setPayDate] = useState(r.payDate);
  const [days, setDays] = useState(String(r.workingDays));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} isDirty={payDate !== r.payDate || days !== String(r.workingDays)} size="sm" title="Pay date and working days">
      <DialogBody>
        <FormGrid>
          <Field label="Pay date" required>
            <Input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </Field>
          <Field label="Working days" required hint="Unpaid leave is worked out from these.">
            <Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} />
          </Field>
        </FormGrid>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button
          onClick={async () => {
            try {
              await run(() => api.put(`/ledger/payroll/runs/${r.id}`, { payDate, workingDays: Number(days) }), { success: 'Saved' });
              refresh(queryClient);
              onClose();
            } catch {
              // The error dialog already explained the failure.
            }
          }}
        >
          Save
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

function LineDialog({ run: r, line, onClose }: { run: PayrollRunDto; line: PayrollLineDto; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [unpaidDays, setUnpaidDays] = useState(line.unpaidDays);
  const [items, setItems] = useState<PayrollItemInput[]>(line.items.map((i) => ({ kind: i.kind, description: i.description, amount: i.amount, taxable: i.taxable, loanId: i.loanId })));
  const [dirty, setDirty] = useState(false);
  const edit = r.canEdit;
  const setItem = (i: number, patch: Partial<PayrollItemInput>) => {
    setItems((all) => all.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    setDirty(true);
  };
  const c = line.calc;
  const rows: [string, string, boolean?][] = [
    ['Basic salary', c.basicSalary],
    ...(n(c.unpaidDeduction) ? ([[`Less unpaid leave (${line.unpaidDays} days)`, `-${c.unpaidDeduction}`]] as [string, string][]) : []),
    ['Allowances taxed', c.taxableAllowances],
    ['Allowances not taxed', c.nonTaxableAllowances],
    ['Overtime', c.overtime],
    ['Bonus', c.bonus],
    ['Other earnings', String(n(c.otherEarnings) + n(c.nonTaxableEarnings))],
    ['Gross pay', c.gross, true],
    [`SSNIT 5.5% on ${ghs(c.ssnitBase)}`, `-${c.employeeSsnit}`],
    ['Chargeable income', c.chargeable],
    ...c.bands.filter((b) => n(b.taxed) > 0).map((b) => [`  ${ghs(b.taxed)} at ${b.rate}%`, b.tax] as [string, string]),
    ...(n(c.bonusFlatTax) ? ([[`Bonus ${ghs(c.bonusFlat)} at the flat rate`, c.bonusFlatTax]] as [string, string][]) : []),
    ...(n(c.overtimeTax) ? ([['Overtime tax (junior staff)', c.overtimeTax]] as [string, string][]) : []),
    ['PAYE', `-${c.paye}`],
    ['Loan and advance repayments', `-${c.loanRepayments}`],
    ['Other deductions', `-${c.deductions}`],
    ['Net pay', c.net, true],
  ];
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} isDirty={dirty} size="xl" title={`${line.fullName} — ${monthLabel(r.month)}`}>
      <DialogBody>
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <p className="text-sm text-ink-muted">
              Basic {ghs(line.basicSalary)}
              {line.allowances.length ? `, allowances ${line.allowances.map((a) => `${a.name} ${ghs(a.amount)}`).join(', ')}` : ''}. Paid by {PAY_METHOD_LABELS[line.payMethod].toLowerCase()}. Change these on the
              employee’s record, then update the run.
            </p>
            <div className="flex items-end gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="ln-unpaid">Unpaid leave (days)</Label>
                <Input
                  id="ln-unpaid"
                  className="w-28"
                  inputMode="decimal"
                  disabled={!edit}
                  value={unpaidDays}
                  onChange={(e) => (setUnpaidDays(e.target.value), setDirty(true))}
                />
              </div>
              <p className="pb-2 text-xs text-ink-muted">of {r.workingDays} working days</p>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold">This month only</h3>
                {edit && (
                  <Button type="button" variant="secondary" size="sm" onClick={() => (setItems([...items, { kind: 'overtime', description: 'Overtime', amount: '', taxable: true, loanId: null }]), setDirty(true))}>
                    <Plus aria-hidden /> Add
                  </Button>
                )}
              </div>
              {items.length === 0 ? (
                <p className="text-sm text-ink-muted">Overtime, bonus, arrears or a one-off deduction. Loan repayments are added by themselves.</p>
              ) : (
                <div className="space-y-2">
                  {items.map((it, i) => (
                    <div key={i} className="flex flex-wrap items-end gap-2">
                      <div className="flex flex-col gap-1">
                        <Label htmlFor={`it-kind-${i}`} className="text-xs">
                          Kind
                        </Label>
                        <NativeSelect
                          id={`it-kind-${i}`}
                          disabled={!edit || it.kind === 'loan'}
                          value={it.kind}
                          onChange={(e) => {
                            const kind = e.target.value as PayrollItemKind;
                            setItem(i, { kind, description: it.description && it.description !== PAYROLL_ITEM_KIND_LABELS[it.kind] ? it.description : PAYROLL_ITEM_KIND_LABELS[kind] });
                          }}
                        >
                          {PAYROLL_ITEM_KINDS.filter((k) => k !== 'loan' || it.kind === 'loan').map((k) => (
                            <option key={k} value={k}>
                              {PAYROLL_ITEM_KIND_LABELS[k]}
                            </option>
                          ))}
                        </NativeSelect>
                      </div>
                      <div className="flex min-w-40 flex-1 flex-col gap-1">
                        <Label htmlFor={`it-desc-${i}`} className="text-xs">
                          Description {it.kind === 'loan' && '(say why if changed)'}
                        </Label>
                        <Input id={`it-desc-${i}`} disabled={!edit} value={it.description} onChange={(e) => setItem(i, { description: e.target.value })} />
                      </div>
                      <div className="flex w-28 flex-col gap-1">
                        <Label htmlFor={`it-amt-${i}`} className="text-xs">
                          GHS
                        </Label>
                        <Input id={`it-amt-${i}`} disabled={!edit} inputMode="decimal" className="text-right" value={String(it.amount)} onChange={(e) => setItem(i, { amount: e.target.value })} />
                      </div>
                      {it.kind === 'earning' && (
                        <div className="pb-2">
                          <Tick id={`it-tax-${i}`} label="Taxed" checked={it.taxable ?? true} onChange={(v) => setItem(i, { taxable: v })} />
                        </div>
                      )}
                      {edit && it.kind !== 'loan' && (
                        <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove" onClick={() => (setItems(items.filter((_, j) => j !== i)), setDirty(true))}>
                          <Trash2 aria-hidden />
                        </Button>
                      )}
                    </div>
                  ))}
                  {items.some((i) => i.kind === 'loan') && <p className="text-xs text-ink-muted">To skip a repayment this month, set it to 0. The balance carries on to next month.</p>}
                </div>
              )}
            </div>
            {line.flags.length > 0 && <p className="rounded-xl bg-warning/10 p-3 text-sm">{line.flags.join('. ')}.</p>}
          </div>
          <div className="rounded-2xl bg-surface-muted/60 p-4">
            <h3 className="mb-2 text-sm font-semibold">How it is worked out{dirty ? ' (before your changes)' : ''}</h3>
            <table className="w-full text-sm">
              <tbody>
                {rows
                  .filter(([, v, strong]) => strong || n(v) !== 0)
                  .map(([l, v, strong]) => (
                    <tr key={l} className={strong ? 'border-t border-border font-semibold' : undefined}>
                      <td className="whitespace-pre py-1 pr-2">{l}</td>
                      <td className="py-1 text-right tabular">{ghs(v)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-ink-muted">Employer SSNIT {ghs(c.employerSsnit)} is paid on top.</p>
          </div>
        </div>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">{edit ? 'Cancel' : 'Close'}</Button>
        </DialogClose>
        {edit && (
          <Button
            onClick={async () => {
              try {
                await run(() => api.put(`/ledger/payroll/runs/${r.id}/lines/${line.id}`, { unpaidDays, items }), { success: 'Pay worked out again' });
                refresh(queryClient);
                onClose();
              } catch {
                // The error dialog already explained the failure.
              }
            }}
          >
            Save and work out
          </Button>
        )}
      </DialogFooter>
    </FormDialog>
  );
}

function PaymentDialog({ run: r, owed, onClose }: { run: PayrollRunDto; owed: PayrollOwedDto; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const banks = useBankAccountOptions();
  const [date, setDate] = useState(todayIso());
  const [amount, setAmount] = useState(owed.outstanding);
  const [accountId, setAccountId] = useState('');
  const [reference, setReference] = useState('');
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} isDirty={Boolean(reference)} size="md" title={`Record payment: ${owed.label}`}>
      <DialogBody>
        <p className="mb-4 text-sm text-ink-muted">
          {ghs(owed.outstanding)} still owed, due {formatDate(owed.dueDate)}. The payment is posted from the bank or cash account and clears what the run owes.
          {owed.kind === 'net' ? ' Pay it in one go, or one payment per bank.' : ''}
        </p>
        <FormGrid>
          <Field label="Date paid" required>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Amount (GHS)" required>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Paid from" required>
            <NativeSelect value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Choose a bank or cash account</option>
              {(banks.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {accountLabel(b)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Reference">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank or receipt reference" />
          </Field>
        </FormGrid>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button
          disabled={!accountId || !Number(amount)}
          onClick={async () => {
            try {
              await run(() => api.post(`/ledger/payroll/runs/${r.id}/payments`, { kind: owed.kind as PayrollPaymentKind, date, amount, accountId, reference }), { success: 'Payment recorded' });
              refresh(queryClient);
              onClose();
            } catch {
              // The error dialog already explained the failure.
            }
          }}
        >
          Record payment
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

// ── Excel files ─────────────────────────────────────────────────────────────

async function registerExcel(r: PayrollRunDto) {
  await downloadRowsExcel(`Payroll-register-${r.month}`, r.lines, [
    { header: 'Staff no.', value: (l) => l.employeeNumber },
    { header: 'Name', value: (l) => l.fullName, width: 28 },
    { header: 'Branch', value: (l) => l.branchName },
    { header: 'Basic', value: (l) => n(l.calc.basicEarned) },
    { header: 'Allowances', value: (l) => n(l.calc.taxableAllowances) + n(l.calc.nonTaxableAllowances) },
    { header: 'Overtime', value: (l) => n(l.calc.overtime) },
    { header: 'Bonus', value: (l) => n(l.calc.bonus) },
    { header: 'Other earnings', value: (l) => n(l.calc.otherEarnings) + n(l.calc.nonTaxableEarnings) },
    { header: 'Gross', value: (l) => n(l.calc.gross) },
    { header: 'SSNIT 5.5%', value: (l) => n(l.calc.employeeSsnit) },
    { header: 'Chargeable', value: (l) => n(l.calc.chargeable) },
    { header: 'PAYE', value: (l) => n(l.calc.paye) },
    { header: 'Loans', value: (l) => n(l.calc.loanRepayments) },
    { header: 'Other deductions', value: (l) => n(l.calc.deductions) },
    { header: 'Net pay', value: (l) => n(l.calc.net) },
    { header: 'Employer SSNIT 13%', value: (l) => n(l.calc.employerSsnit) },
  ], 'Register');
}

async function payeExcel(r: PayrollRunDto) {
  await downloadRowsExcel(`PAYE-return-${r.month}`, r.lines, [
    { header: 'Ghana Card (TIN)', value: (l) => l.ghanaCard, width: 18 },
    { header: 'Name of employee', value: (l) => l.fullName, width: 28 },
    { header: 'Position', value: (l) => l.jobTitle },
    { header: 'Resident', value: (l) => (l.resident ? 'Yes' : 'No') },
    { header: 'Basic salary', value: (l) => n(l.calc.basicEarned) },
    { header: 'Employee SSNIT', value: (l) => n(l.calc.employeeSsnit) },
    { header: 'Allowances (taxed)', value: (l) => n(l.calc.taxableAllowances) + n(l.calc.otherEarnings) },
    { header: 'Overtime', value: (l) => n(l.calc.overtime) },
    { header: 'Overtime tax', value: (l) => n(l.calc.overtimeTax) },
    { header: 'Bonus', value: (l) => n(l.calc.bonus) },
    { header: 'Bonus tax (flat)', value: (l) => n(l.calc.bonusFlatTax) },
    { header: 'Chargeable income', value: (l) => n(l.calc.chargeable) },
    { header: 'Tax on chargeable income', value: (l) => n(l.calc.bandTax) },
    { header: 'Total PAYE', value: (l) => n(l.calc.paye) },
  ], 'PAYE');
}

async function ssnitExcel(r: PayrollRunDto) {
  const rows = r.lines.filter((l) => n(l.calc.employeeSsnit) || n(l.calc.employerSsnit));
  await downloadRowsExcel(`SSNIT-${r.month}`, rows, [
    { header: 'SSNIT number', value: (l) => l.ssnitNumber, width: 16 },
    { header: 'Ghana Card', value: (l) => l.ghanaCard, width: 18 },
    { header: 'Name', value: (l) => l.fullName, width: 28 },
    { header: 'Basic salary', value: (l) => n(l.calc.ssnitBase) },
    { header: 'Employee 5.5%', value: (l) => n(l.calc.employeeSsnit) },
    { header: 'Employer 13%', value: (l) => n(l.calc.employerSsnit) },
    { header: 'Total 18.5%', value: (l) => n(l.calc.employeeSsnit) + n(l.calc.employerSsnit) },
    { header: 'Tier 1 (13.5%)', value: (l) => n(l.calc.tier1) },
    { header: 'Tier 2 (5%)', value: (l) => n(l.calc.tier2) },
  ], 'SSNIT');
}

async function tier2Excel(r: PayrollRunDto) {
  const rows = r.lines.filter((l) => n(l.calc.tier2)).sort((a, b) => (a.tier2Trustee ?? '').localeCompare(b.tier2Trustee ?? '') || a.fullName.localeCompare(b.fullName));
  await downloadRowsExcel(`Tier2-${r.month}`, rows, [
    { header: 'Trustee', value: (l) => l.tier2Trustee ?? 'Not recorded', width: 24 },
    { header: 'SSNIT number', value: (l) => l.ssnitNumber, width: 16 },
    { header: 'Name', value: (l) => l.fullName, width: 28 },
    { header: 'Basic salary', value: (l) => n(l.calc.ssnitBase) },
    { header: 'Tier 2 (5%)', value: (l) => n(l.calc.tier2) },
  ], 'Tier 2');
}

async function bankExcel(r: PayrollRunDto) {
  const rows = r.lines.filter((l) => n(l.calc.net) > 0).sort((a, b) => a.payMethod.localeCompare(b.payMethod) || (a.bankName ?? '').localeCompare(b.bankName ?? '') || a.fullName.localeCompare(b.fullName));
  await downloadRowsExcel(`Salary-payments-${r.month}`, rows, [
    { header: 'Paid by', value: (l) => PAY_METHOD_LABELS[l.payMethod] },
    { header: 'Bank', value: (l) => l.bankName, width: 20 },
    { header: 'Branch', value: (l) => l.bankBranch },
    { header: 'Account name', value: (l) => l.accountName ?? l.fullName, width: 28 },
    { header: 'Account or wallet number', value: (l) => l.accountNumber, width: 22 },
    { header: 'Employee', value: (l) => `${l.employeeNumber} ${l.fullName}`, width: 28 },
    { header: 'Amount', value: (l) => n(l.calc.net) },
    { header: 'Narration', value: () => `Salary ${monthLabel(r.month)}`, width: 22 },
  ], 'Payments');
}

// ── Rates ────────────────────────────────────────────────────────────────────

const RATE_FIELDS: [keyof PayrollRates, string, string][] = [
  ['ssnitEmployeeRate', 'Employee SSNIT %', 'Deducted from pay.'],
  ['ssnitEmployerRate', 'Employer SSNIT %', 'Paid by the company.'],
  ['tier2Rate', 'Tier 2 %', 'Part of the total, paid to the trustee.'],
  ['ssnitFloor', 'SSNIT minimum a month (GHS)', 'Contributions on at least this.'],
  ['ssnitCeiling', 'SSNIT maximum a month (GHS)', 'Nothing above this.'],
  ['bonusCapPercent', 'Bonus limit, % of annual basic', 'Bonus up to this is taxed at the flat rate.'],
  ['bonusRate', 'Bonus flat rate %', ''],
  ['overtimeThresholdPercent', 'Junior staff overtime limit, % of basic', 'Taxed at the lower rate up to this.'],
  ['overtimeLowRate', 'Overtime rate up to the limit %', ''],
  ['overtimeHighRate', 'Overtime rate above the limit %', ''],
  ['nonResidentRate', 'Non-resident flat rate %', ''],
];

function Rates() {
  const query = useQuery({ queryKey: [...payrollKey, 'rates'], queryFn: ({ signal }) => api.get<PayrollRatesDto[]>('/ledger/payroll/rates', undefined, signal) });
  const [edit, setEdit] = useState<{ rates: PayrollRatesDto | null; copy: PayrollRatesDto | null } | null>(null);
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!query.data) return <Loading />;
  return (
    <>
      <div className="mb-4 flex items-start justify-between gap-4">
        <p className="max-w-3xl text-sm text-ink-muted">
          Each set of rates applies from its date until the next. When the law changes, add new rates from the month it applies; past months keep the rates they were run with. Check the figures with the
          tax adviser before the first live run.
        </p>
        <Button onClick={() => setEdit({ rates: null, copy: query.data[0] ?? null })}>
          <Plus aria-hidden /> New rates
        </Button>
      </div>
      <div className="space-y-4">
        {query.data.map((r) => (
          <Card key={r.id} className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold">From {formatDate(r.effectiveFrom)}</h3>
                {r.note && <p className="text-sm text-ink-muted">{r.note}</p>}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-ink-muted">{r.runs ? `Used by ${r.runs} ${r.runs === 1 ? 'run' : 'runs'}` : 'Not used yet'}</span>
                {!r.runs && (
                  <Button variant="secondary" size="sm" onClick={() => setEdit({ rates: r, copy: null })}>
                    <Pencil aria-hidden /> Edit
                  </Button>
                )}
              </div>
            </div>
            <div className="grid gap-6 lg:grid-cols-2">
              <LedgerTable
                caption="PAYE bands"
                rows={bandRows(r.rates)}
                rowKey={(b) => b.label}
                columns={[
                  { key: 'b', header: 'Chargeable income a month', cell: (b) => b.label },
                  { key: 'r', header: 'Rate', align: 'right', cell: (b) => `${b.rate}%` },
                ]}
              />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {RATE_FIELDS.map(([k, l]) => (
                  <div key={k}>
                    <dt className="text-xs text-ink-muted">{l}</dt>
                    <dd className="tabular">{String(r.rates[k])}</dd>
                  </div>
                ))}
                <div>
                  <dt className="text-xs text-ink-muted">SSNIT on</dt>
                  <dd>{r.rates.ssnitOnAllowances ? 'Basic salary and allowances' : 'Basic salary only'}</dd>
                </div>
              </dl>
            </div>
          </Card>
        ))}
      </div>
      {edit && <RatesDialog rates={edit.rates} copy={edit.copy} onClose={() => setEdit(null)} />}
    </>
  );
}

function bandRows(rates: PayrollRates) {
  let from = 0;
  return rates.payeBands.map((b, i) => {
    const width = b.width === null ? null : Number(b.width);
    const label = width === null ? `Above ${ghs(from)}` : i === 0 ? `First ${ghs(width)}` : `Next ${ghs(width)}`;
    if (width !== null) from += width;
    return { label, rate: b.rate };
  });
}

function RatesDialog({ rates, copy, onClose }: { rates: PayrollRatesDto | null; copy: PayrollRatesDto | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const source = rates ?? copy;
  const nextMonth = (() => {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  })();
  const [effectiveFrom, setEffectiveFrom] = useState(rates?.effectiveFrom ?? nextMonth);
  const [note, setNote] = useState(rates?.note ?? '');
  const [value, setValue] = useState<PayrollRatesInputShape>(
    (source?.rates as PayrollRatesInputShape) ?? {
      payeBands: [{ width: null, rate: '0' }],
      ssnitEmployeeRate: '5.5',
      ssnitEmployerRate: '13',
      tier2Rate: '5',
      ssnitFloor: '0',
      ssnitCeiling: '69000',
      ssnitOnAllowances: false,
      bonusCapPercent: '15',
      bonusRate: '5',
      overtimeThresholdPercent: '50',
      overtimeLowRate: '5',
      overtimeHighRate: '10',
      nonResidentRate: '25',
    },
  );
  const [dirty, setDirty] = useState(false);
  const set = (patch: Partial<PayrollRatesInputShape>) => {
    setValue((v) => ({ ...v, ...patch }));
    setDirty(true);
  };
  const bands = value.payeBands;
  const setBand = (i: number, patch: Partial<(typeof bands)[number]>) => set({ payeBands: bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} isDirty={dirty} size="xl" title={rates ? `Rates from ${formatDate(rates.effectiveFrom)}` : 'New payroll rates'}>
      <DialogBody className="space-y-5">
        <FormGrid>
          <Field label="Apply from (first of a month)" required>
            <Input type="date" value={effectiveFrom} onChange={(e) => (setEffectiveFrom(e.target.value), setDirty(true))} />
          </Field>
          <Field label="Note" hint="Where the figures come from.">
            <Input value={note} onChange={(e) => (setNote(e.target.value), setDirty(true))} />
          </Field>
        </FormGrid>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">PAYE bands, monthly</h3>
            <Button type="button" variant="secondary" size="sm" onClick={() => set({ payeBands: [...bands.slice(0, -1), { width: '', rate: '' }, bands[bands.length - 1]!] })}>
              <Plus aria-hidden /> Add band
            </Button>
          </div>
          <div className="space-y-2">
            {bands.map((b, i) => {
              const last = i === bands.length - 1;
              return (
                <div key={i} className="flex items-end gap-2">
                  <div className="flex w-48 flex-col gap-1">
                    <Label htmlFor={`band-w-${i}`} className="text-xs">
                      {last ? 'Everything above' : i === 0 ? 'First (GHS)' : 'Next (GHS)'}
                    </Label>
                    <Input id={`band-w-${i}`} inputMode="decimal" disabled={last} value={last ? '' : String(b.width ?? '')} onChange={(e) => setBand(i, { width: e.target.value })} />
                  </div>
                  <div className="flex w-28 flex-col gap-1">
                    <Label htmlFor={`band-r-${i}`} className="text-xs">
                      Rate %
                    </Label>
                    <Input id={`band-r-${i}`} inputMode="decimal" value={String(b.rate)} onChange={(e) => setBand(i, { rate: e.target.value })} />
                  </div>
                  {!last && bands.length > 1 && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove band" onClick={() => set({ payeBands: bands.filter((_, j) => j !== i) })}>
                      <Trash2 aria-hidden />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {RATE_FIELDS.map(([k, l, hint]) => (
            <div key={k} className="flex flex-col gap-1">
              <Label htmlFor={`rate-${k}`} className="text-xs">
                {l}
              </Label>
              <Input id={`rate-${k}`} inputMode="decimal" value={String(value[k as keyof PayrollRatesInputShape] ?? '')} onChange={(e) => set({ [k]: e.target.value } as Partial<PayrollRatesInputShape>)} />
              {hint && <p className="text-xs text-ink-muted">{hint}</p>}
            </div>
          ))}
        </div>
        <Tick id="rate-allow" label="Charge SSNIT on allowances as well as basic salary" checked={Boolean(value.ssnitOnAllowances)} onChange={(v) => set({ ssnitOnAllowances: v })} />
      </DialogBody>
      <DialogFooter>
        {rates && (
          <Button
            variant="ghost"
            className="mr-auto"
            onClick={async () => {
              try {
                await run(() => api.delete(`/ledger/payroll/rates/${rates.id}`), { success: 'Rates deleted' });
                refresh(queryClient);
                onClose();
              } catch {
                // The error dialog already explained the failure.
              }
            }}
          >
            <Trash2 aria-hidden /> Delete
          </Button>
        )}
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button
          onClick={async () => {
            try {
              const body = { effectiveFrom, note, rates: value };
              await run(() => (rates ? api.put(`/ledger/payroll/rates/${rates.id}`, body) : api.post('/ledger/payroll/rates', body)), { success: 'Rates saved' });
              refresh(queryClient);
              onClose();
            } catch {
              // The error dialog already explained the failure.
            }
          }}
        >
          Save rates
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

// ── Year end ────────────────────────────────────────────────────────────────

function YearEnd() {
  const [year, setYear] = useState(String(new Date().getUTCFullYear()));
  const query = useQuery({
    queryKey: [...payrollKey, 'annual', year],
    queryFn: ({ signal }) => api.get<PayeAnnualDto>('/ledger/payroll/annual', { year }, signal),
    enabled: /^\d{4}$/.test(year),
  });
  const d = query.data;
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <FilterField id="ye-year" label="Year">
          <Input id="ye-year" inputMode="numeric" className="w-28" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} />
        </FilterField>
        {d && d.rows.length > 0 && (
          <Button
            variant="secondary"
            onClick={() =>
              void downloadRowsExcel(`PAYE-reconciliation-${d.year}`, d.rows, [
                { header: 'Ghana Card (TIN)', value: (r) => r.ghanaCard, width: 18 },
                { header: 'Staff no.', value: (r) => r.number },
                { header: 'Name', value: (r) => r.fullName, width: 28 },
                ...months.map((m) => ({ header: `PAYE ${monthLabel(m).slice(0, 3)}`, value: (r: PayeAnnualDto['rows'][number]) => Number(r.months.find((x) => x.month === m)?.paye ?? 0) })),
                { header: 'Gross pay', value: (r) => Number(r.gross) },
                { header: 'Employee SSNIT', value: (r) => Number(r.employeeSsnit) },
                { header: 'Chargeable income', value: (r) => Number(r.chargeable) },
                { header: 'PAYE', value: (r) => Number(r.paye) },
              ], 'PAYE reconciliation')
            }
          >
            <FileSpreadsheet aria-hidden /> Annual PAYE reconciliation
          </Button>
        )}
      </div>
      <Card className="overflow-hidden">
        {query.isError ? (
          <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : !d ? (
          <Loading />
        ) : d.rows.length === 0 ? (
          <EmptyState title={`No approved payroll in ${d.year}`} description="Each employee's twelve months show here for GRA's annual return." />
        ) : (
          <>
            <LedgerTable
              caption="PAYE for the year"
              rows={d.rows}
              rowKey={(r) => r.employeeId}
              columns={[
                { key: 'n', header: 'Employee', cell: (r) => `${r.number} ${r.fullName}` },
                { key: 'c', header: 'Ghana Card', cell: (r) => r.ghanaCard ?? '—' },
                { key: 'm', header: 'Months', align: 'right', cell: (r) => r.months.length },
                { key: 'g', header: 'Gross', align: 'right', cell: (r) => ghs(r.gross) },
                { key: 's', header: 'SSNIT', align: 'right', cell: (r) => ghs(r.employeeSsnit) },
                { key: 'ch', header: 'Chargeable', align: 'right', cell: (r) => ghs(r.chargeable) },
                { key: 'p', header: 'PAYE', align: 'right', cell: (r) => ghs(r.paye) },
              ]}
              footer={[['Total', '', '', ghs(d.gross), ghs(d.employeeSsnit), ghs(d.chargeable), ghs(d.paye)]]}
            />
            <p className={`p-4 text-sm ${Math.abs(n(d.paye) - n(d.postedPaye)) < 0.005 ? 'text-ink-muted' : 'text-warning'}`}>
              PAYE posted to the books by payroll runs in {d.year}: {ghs(d.postedPaye)}.{' '}
              {Math.abs(n(d.paye) - n(d.postedPaye)) < 0.005 ? 'It agrees with the total above.' : 'It differs from the total above: check for runs posted after the lock date or before the books started.'}
            </p>
          </>
        )}
      </Card>
    </>
  );
}
