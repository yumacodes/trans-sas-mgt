import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Ban, Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import {
  LOAN_KIND_LABELS,
  LOAN_KINDS,
  PAY_METHOD_LABELS,
  PAY_METHODS,
  PAYROLL_RUN_STATUS_LABELS,
  type EmployeeAllowanceInput,
  type EmployeeDto,
  type EmployeeInput,
  type EmployeeListItemDto,
  type EmployeeLoanDto,
  type EmployeeLoanInput,
  type LoanKind,
  type PayMethod,
} from '@tsm/shared';
import { ConfirmDialog, FormDialog, ReasonDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { DetailList, RecordModal } from '@/components/app/RecordModal';
import { EmptyState, ErrorState } from '@/components/app/States';
import { useOpenParam } from '@/components/app/useOpenParam';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { formatDate, todayIso } from '@/lib/format';
import { useBranchOptions } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { Loading, useReportParams } from './LedgerReportPages';
import { LedgerTable } from './LedgerTable';
import { accountLabel, ghs, useBankAccountOptions } from './ledgerData';

export const payrollKey = [...qk.ledger, 'payroll'] as const;
export const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const refresh = (queryClient: ReturnType<typeof useQueryClient>) => void queryClient.invalidateQueries({ queryKey: qk.ledger });

export function Tick({ id, label, checked, onChange, hint }: { id: string; label: ReactNode; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} className="mt-0.5" />
      <div>
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
        {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      </div>
    </div>
  );
}

export function useEmployees() {
  return useQuery({
    queryKey: [...payrollKey, 'employees'],
    queryFn: ({ signal }) => api.get<EmployeeListItemDto[]>('/ledger/payroll/employees', undefined, signal),
  });
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function EmployeesPage() {
  const [p, set] = useReportParams(['tab', 'show'] as const);
  const tab = p.tab || 'employees';
  const [viewId, setViewId, closeView] = useOpenParam();
  const [form, setForm] = useState<{ open: boolean; employee: EmployeeDto | null }>({ open: false, employee: null });
  const [loan, setLoan] = useState<{ open: boolean; employeeId: string | null }>({ open: false, employeeId: null });

  return (
    <>
      <PageHeader
        title="Employees"
        description="Everyone the company pays, whether or not they sign in: pay, allowances, tax and SSNIT numbers, bank details, loans and pay history. Only the Account Officer sees this page."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setLoan({ open: true, employeeId: null })}>
              <Plus aria-hidden /> Loan or advance
            </Button>
            <Button onClick={() => setForm({ open: true, employee: null })}>
              <UserPlus aria-hidden /> Add an employee
            </Button>
          </div>
        }
      />
      <Tabs value={tab} onValueChange={(v) => set('tab', v === 'employees' ? '' : v)}>
        <TabsList className="mb-4">
          <TabsTrigger value="employees">Employees</TabsTrigger>
          <TabsTrigger value="loans">Loans & advances</TabsTrigger>
        </TabsList>
        <TabsContent value="employees">
          <EmployeeList show={p.show} setShow={(v) => set('show', v)} onOpen={setViewId} />
        </TabsContent>
        <TabsContent value="loans">
          <LoanList />
        </TabsContent>
      </Tabs>
      <EmployeeView
        id={viewId}
        onClose={closeView}
        onEdit={(employee) => setForm({ open: true, employee })}
        onLoan={(employeeId) => setLoan({ open: true, employeeId })}
      />
      <EmployeeFormDialog open={form.open} employee={form.employee} onOpenChange={(open) => setForm((f) => ({ ...f, open }))} onSaved={(e) => setViewId(e.id)} />
      <LoanDialog open={loan.open} employeeId={loan.employeeId} onOpenChange={(open) => setLoan((l) => ({ ...l, open }))} />
    </>
  );
}

function EmployeeList({ show, setShow, onOpen }: { show: string; setShow: (v: string) => void; onOpen: (id: string) => void }) {
  const query = useEmployees();
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!query.data) return <Loading />;
  const rows = query.data.filter((e) => (show === 'left' ? !e.active : show === 'all' ? true : e.active));
  return (
    <>
      <div className="mb-3 flex gap-2">
        {[
          ['', 'On the payroll'],
          ['left', 'Left'],
          ['all', 'Everyone'],
        ].map(([v, l]) => (
          <Button key={v} size="sm" variant={show === v ? 'primary' : 'secondary'} onClick={() => setShow(v!)}>
            {l}
          </Button>
        ))}
      </div>
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <EmptyState title="Nobody here yet" description="Add each person the company pays, with their basic salary, allowances, Ghana Card and SSNIT numbers and how they are paid." />
        ) : (
          <LedgerTable
            caption="Employees"
            rows={rows}
            rowKey={(e) => e.id}
            columns={[
              {
                key: 'name',
                header: 'Employee',
                cell: (e) => (
                  <button type="button" className="text-left text-accent hover:underline" onClick={() => onOpen(e.id)}>
                    {e.fullName}
                    <span className="block text-xs text-ink-muted">
                      {e.number}
                      {e.jobTitle ? ` · ${e.jobTitle}` : ''}
                    </span>
                  </button>
                ),
              },
              { key: 'branch', header: 'Branch', cell: (e) => e.branchName ?? '—' },
              { key: 'paid', header: 'Paid by', cell: (e) => PAY_METHOD_LABELS[e.payMethod] },
              { key: 'basic', header: 'Basic salary', align: 'right', cell: (e) => ghs(e.basicSalary) },
              { key: 'allow', header: 'Allowances', align: 'right', cell: (e) => ghs(e.allowancesTotal) },
              { key: 'loan', header: 'Loan balance', align: 'right', cell: (e) => (Number(e.loanBalance) ? ghs(e.loanBalance) : '—') },
              {
                key: 'missing',
                header: 'Needs',
                cell: (e) =>
                  e.missing.length ? (
                    <Badge tone="warning">{e.missing.join(', ')}</Badge>
                  ) : !e.active ? (
                    <Badge>Left {e.endDate ? formatDate(e.endDate) : ''}</Badge>
                  ) : (
                    ''
                  ),
              },
            ]}
          />
        )}
      </Card>
    </>
  );
}

function EmployeeView({ id, onClose, onEdit, onLoan }: { id: string | null; onClose: () => void; onEdit: (e: EmployeeDto) => void; onLoan: (employeeId: string) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [remove, setRemove] = useState(false);
  const query = useQuery({
    queryKey: [...payrollKey, 'employee', id],
    queryFn: ({ signal }) => api.get<EmployeeDto>(`/ledger/payroll/employees/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
  const e = query.data;
  return (
    <>
      <RecordModal
        open={Boolean(id)}
        onOpenChange={(o) => !o && onClose()}
        title={e?.fullName ?? 'Employee'}
        reference={e?.number}
        subtitle={e ? [e.jobTitle, e.branchName].filter(Boolean).join(' · ') || undefined : undefined}
        status={e && (e.active ? <Badge tone="success">On the payroll</Badge> : <Badge>Left</Badge>)}
        loading={query.isLoading}
        error={query.isError ? errorMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        actions={
          e && (
            <>
              <Button variant="secondary" onClick={() => onLoan(e.id)}>
                <Plus aria-hidden /> Loan or advance
              </Button>
              <Button onClick={() => onEdit(e)}>
                <Pencil aria-hidden /> Edit
              </Button>
            </>
          )
        }
        menu={e && !e.history.length && !e.loans.length ? [{ label: 'Delete', icon: <Trash2 aria-hidden />, destructive: true, onSelect: () => setRemove(true) }] : undefined}
        tabs={
          e
            ? [
                {
                  value: 'details',
                  label: 'Details',
                  content: (
                    <div className="space-y-4">
                      {e.missing.length > 0 && <p className="rounded-xl bg-warning-soft p-3 text-sm">Missing for the returns and payslips: {e.missing.join(', ')}.</p>}
                      <DetailList
                        items={[
                          { label: 'Basic salary a month', value: ghs(e.basicSalary) },
                          { label: 'Started', value: formatDate(e.startDate) },
                          { label: 'Last day', value: e.endDate ? formatDate(e.endDate) : null },
                          { label: 'Ghana Card (TIN)', value: e.ghanaCard },
                          { label: 'SSNIT number', value: e.ssnitExempt ? 'Exempt from SSNIT' : e.ssnitNumber },
                          { label: 'Tier 2 trustee', value: e.tier2Trustee },
                          {
                            label: 'Paid by',
                            value:
                              e.payMethod === 'cash'
                                ? 'Cash'
                                : `${PAY_METHOD_LABELS[e.payMethod]}: ${[e.bankName, e.bankBranch].filter(Boolean).join(', ')} ${e.accountNumber ?? ''}${e.accountName ? ` (${e.accountName})` : ''}`,
                            wide: true,
                          },
                          { label: 'Tax', value: `${e.resident ? 'Resident' : 'Non-resident (flat rate)'}${e.juniorStaff ? ', junior staff overtime rates' : ''}` },
                          { label: 'Email', value: e.email },
                          { label: 'Phone', value: e.phone },
                          { label: 'Signs in as', value: e.userName },
                          { label: 'Notes', value: e.notes, wide: true },
                        ]}
                      />
                      <LedgerTable
                        caption="Allowances"
                        rows={e.allowances}
                        rowKey={(a) => a.id}
                        columns={[
                          { key: 'n', header: 'Allowance', cell: (a) => `${a.name}${a.isActive ? '' : ' (stopped)'}` },
                          { key: 't', header: 'Taxed', cell: (a) => (a.taxable ? 'Yes' : 'No') },
                          { key: 'a', header: 'A month', align: 'right', cell: (a) => ghs(a.amount) },
                        ]}
                      />
                    </div>
                  ),
                },
                {
                  value: 'loans',
                  label: `Loans${e.loans.length ? ` (${e.loans.length})` : ''}`,
                  content: e.loans.length ? <LoanTable rows={e.loans} showEmployee={false} /> : <EmptyState title="No loans or advances" description="Loans and salary advances are repaid from pay each month." />,
                },
                {
                  value: 'history',
                  label: 'Pay history',
                  content: e.history.length ? (
                    <LedgerTable
                      caption="Pay history"
                      rows={e.history}
                      rowKey={(h) => h.runId}
                      columns={[
                        {
                          key: 'm',
                          header: 'Month',
                          cell: (h) => (
                            <Link to={`/accounting/payroll/${h.runId}`} className="text-accent hover:underline">
                              {monthLabel(h.month)}
                            </Link>
                          ),
                        },
                        { key: 's', header: 'Status', cell: (h) => PAYROLL_RUN_STATUS_LABELS[h.status] },
                        { key: 'g', header: 'Gross', align: 'right', cell: (h) => ghs(h.gross) },
                        { key: 'ss', header: 'SSNIT', align: 'right', cell: (h) => ghs(h.employeeSsnit) },
                        { key: 'p', header: 'PAYE', align: 'right', cell: (h) => ghs(h.paye) },
                        { key: 'd', header: 'Other deductions', align: 'right', cell: (h) => ghs(h.deductions) },
                        { key: 'n', header: 'Net', align: 'right', cell: (h) => ghs(h.net) },
                      ]}
                    />
                  ) : (
                    <EmptyState title="Not paid through payroll yet" description="Each month's pay shows here once a run includes them." />
                  ),
                },
              ]
            : []
        }
      />
      {e && (
        <ConfirmDialog
          open={remove}
          onOpenChange={setRemove}
          title={`Delete ${e.fullName}?`}
          description="Only someone never paid and with no loans can be deleted. For anyone who leaves, enter their last day instead."
          confirmLabel="Delete"
          destructive
          onConfirm={async () => {
            await run(() => api.delete(`/ledger/payroll/employees/${e.id}`), { success: 'Employee deleted' });
            refresh(queryClient);
            onClose();
          }}
        />
      )}
    </>
  );
}

// ── Employee form ────────────────────────────────────────────────────────────

const emptyEmployee = (): EmployeeInput => ({
  fullName: '',
  branchId: null,
  jobTitle: '',
  email: '',
  phone: '',
  startDate: todayIso(),
  endDate: null,
  ghanaCard: '',
  ssnitNumber: '',
  tier2Trustee: '',
  payMethod: 'bank',
  bankName: '',
  bankBranch: '',
  accountName: '',
  accountNumber: '',
  basicSalary: '',
  resident: true,
  ssnitExempt: false,
  juniorStaff: false,
  userId: null,
  notes: '',
  allowances: [],
});

const toInput = (e: EmployeeDto): EmployeeInput => ({
  fullName: e.fullName,
  branchId: e.branchId,
  jobTitle: e.jobTitle ?? '',
  email: e.email ?? '',
  phone: e.phone ?? '',
  startDate: e.startDate,
  endDate: e.endDate,
  ghanaCard: e.ghanaCard ?? '',
  ssnitNumber: e.ssnitNumber ?? '',
  tier2Trustee: e.tier2Trustee ?? '',
  payMethod: e.payMethod,
  bankName: e.bankName ?? '',
  bankBranch: e.bankBranch ?? '',
  accountName: e.accountName ?? '',
  accountNumber: e.accountNumber ?? '',
  basicSalary: e.basicSalary,
  resident: e.resident,
  ssnitExempt: e.ssnitExempt,
  juniorStaff: e.juniorStaff,
  userId: e.userId,
  notes: e.notes ?? '',
  allowances: e.allowances.map((a) => ({ id: a.id, name: a.name, amount: a.amount, taxable: a.taxable, isActive: a.isActive })),
});

function EmployeeFormDialog({ open, employee, onOpenChange, onSaved }: { open: boolean; employee: EmployeeDto | null; onOpenChange: (open: boolean) => void; onSaved: (e: EmployeeDto) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const branches = useBranchOptions();
  const users = useQuery({
    queryKey: [...payrollKey, 'user-options'],
    queryFn: ({ signal }) => api.get<{ id: string; fullName: string; employeeId: string | null }[]>('/ledger/payroll/user-options', undefined, signal),
    enabled: open,
  });
  const [value, setValue] = useState<EmployeeInput>(emptyEmployee);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (open) {
      setValue(employee ? toInput(employee) : emptyEmployee());
      setDirty(false);
    }
  }, [open, employee]);
  const set = (patch: Partial<EmployeeInput>) => {
    setValue((v) => ({ ...v, ...patch }));
    setDirty(true);
  };
  const text = (key: keyof EmployeeInput) => ({
    value: (value[key] as string | null | undefined) ?? '',
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value } as Partial<EmployeeInput>),
  });
  const allowances = (value.allowances ?? []) as EmployeeAllowanceInput[];
  const setAllowance = (i: number, patch: Partial<EmployeeAllowanceInput>) => set({ allowances: allowances.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const method = value.payMethod as PayMethod;

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={dirty} size="xl" title={employee ? `Edit ${employee.fullName}` : 'Add an employee'}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={async (ev) => {
          ev.preventDefault();
          try {
            const saved = await run(() => (employee ? api.put<EmployeeDto>(`/ledger/payroll/employees/${employee.id}`, value) : api.post<EmployeeDto>('/ledger/payroll/employees', value)), {
              success: employee ? 'Employee saved' : 'Employee added',
            });
            refresh(queryClient);
            onOpenChange(false);
            if (saved) onSaved(saved);
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      >
        <DialogBody className="space-y-6">
          <section>
            <h3 className="mb-3 text-sm font-semibold">Who</h3>
            <FormGrid>
              <Field label="Full name" required>
                <Input {...text('fullName')} />
              </Field>
              <Field label="Job title">
                <Input {...text('jobTitle')} />
              </Field>
              <Field label="Branch" hint="Their pay is charged to this branch.">
                <NativeSelect value={value.branchId ?? ''} onChange={(e) => set({ branchId: e.target.value || null })}>
                  <option value="">No branch</option>
                  {(branches.data ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Signs in to the app as" hint="Optional. Drivers, cleaners and security staff often don't sign in.">
                <NativeSelect value={value.userId ?? ''} onChange={(e) => set({ userId: e.target.value || null })}>
                  <option value="">Doesn't sign in</option>
                  {(users.data ?? [])
                    .filter((u) => !u.employeeId || u.employeeId === employee?.id)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}
                      </option>
                    ))}
                </NativeSelect>
              </Field>
              <Field label="Email" hint="Payslips are emailed here.">
                <Input type="email" {...text('email')} />
              </Field>
              <Field label="Phone">
                <Input {...text('phone')} />
              </Field>
              <Field label="Start date" required>
                <Input type="date" value={value.startDate} onChange={(e) => set({ startDate: e.target.value })} />
              </Field>
              <Field label="Last day" hint="Fill in when they leave. They drop off the payroll after that month.">
                <Input type="date" value={value.endDate ?? ''} onChange={(e) => set({ endDate: e.target.value || null })} />
              </Field>
            </FormGrid>
          </section>

          <section>
            <h3 className="mb-3 text-sm font-semibold">Pay</h3>
            <FormGrid>
              <Field label="Basic salary a month (GHS)" required>
                <Input inputMode="decimal" {...text('basicSalary')} />
              </Field>
              <div className="flex flex-col gap-2 pt-6">
                <Tick id="emp-resident" label="Resident in Ghana for tax" hint="Non-residents pay a flat rate on all pay." checked={value.resident ?? true} onChange={(v) => set({ resident: v })} />
                <Tick id="emp-junior" label="Junior staff" hint="Their overtime is taxed at 5% and 10% instead of through the bands." checked={value.juniorStaff ?? false} onChange={(v) => set({ juniorStaff: v })} />
                <Tick id="emp-exempt" label="Exempt from SSNIT" hint="For example already on pension." checked={value.ssnitExempt ?? false} onChange={(v) => set({ ssnitExempt: v })} />
              </div>
            </FormGrid>
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-medium">Regular allowances</h4>
                <Button type="button" variant="secondary" size="sm" onClick={() => set({ allowances: [...allowances, { name: '', amount: '', taxable: true, isActive: true }] })}>
                  <Plus aria-hidden /> Add allowance
                </Button>
              </div>
              {allowances.length === 0 ? (
                <p className="text-sm text-ink-muted">None. Transport, rent, responsibility and similar allowances paid every month go here.</p>
              ) : (
                <div className="space-y-2">
                  {allowances.map((a, i) => (
                    <div key={i} className="flex flex-wrap items-end gap-3">
                      <div className="flex flex-1 flex-col gap-1">
                        <Label htmlFor={`al-name-${i}`} className="text-xs">
                          Allowance
                        </Label>
                        <Input id={`al-name-${i}`} value={a.name} onChange={(e) => setAllowance(i, { name: e.target.value })} placeholder="Transport" />
                      </div>
                      <div className="flex w-32 flex-col gap-1">
                        <Label htmlFor={`al-amt-${i}`} className="text-xs">
                          A month
                        </Label>
                        <Input id={`al-amt-${i}`} inputMode="decimal" className="text-right" value={String(a.amount)} onChange={(e) => setAllowance(i, { amount: e.target.value })} />
                      </div>
                      <div className="pb-2">
                        <Tick id={`al-tax-${i}`} label="Taxed" checked={a.taxable ?? true} onChange={(v) => setAllowance(i, { taxable: v })} />
                      </div>
                      <div className="pb-2">
                        <Tick id={`al-on-${i}`} label="Paid now" checked={a.isActive ?? true} onChange={(v) => setAllowance(i, { isActive: v })} />
                      </div>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${a.name || 'allowance'}`} onClick={() => set({ allowances: allowances.filter((_, j) => j !== i) })}>
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section>
            <h3 className="mb-3 text-sm font-semibold">Tax, SSNIT and pension</h3>
            <FormGrid>
              <Field label="Ghana Card number" hint="Also their TIN for GRA.">
                <Input {...text('ghanaCard')} placeholder="GHA-000000000-0" />
              </Field>
              <Field label="SSNIT number">
                <Input {...text('ssnitNumber')} />
              </Field>
              <Field label="Tier 2 trustee" className="sm:col-span-2">
                <Input {...text('tier2Trustee')} />
              </Field>
            </FormGrid>
          </section>

          <section>
            <h3 className="mb-3 text-sm font-semibold">How they are paid</h3>
            <FormGrid>
              <Field label="Paid by" required>
                <NativeSelect value={method} onChange={(e) => set({ payMethod: e.target.value as PayMethod })}>
                  {PAY_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {PAY_METHOD_LABELS[m]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {method === 'bank' && (
                <>
                  <Field label="Bank" required>
                    <Input {...text('bankName')} />
                  </Field>
                  <Field label="Bank branch">
                    <Input {...text('bankBranch')} />
                  </Field>
                </>
              )}
              {method !== 'cash' && (
                <>
                  <Field label={method === 'bank' ? 'Account number' : 'Mobile money number'} required>
                    <Input {...text('accountNumber')} />
                  </Field>
                  <Field label="Account name">
                    <Input {...text('accountName')} />
                  </Field>
                </>
              )}
              <Field label="Notes" className="sm:col-span-2">
                <Textarea rows={2} {...text('notes')} />
              </Field>
            </FormGrid>
          </section>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">{employee ? 'Save' : 'Add employee'}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

// ── Loans ────────────────────────────────────────────────────────────────────

function LoanList() {
  const query = useQuery({
    queryKey: [...payrollKey, 'loans'],
    queryFn: ({ signal }) => api.get<EmployeeLoanDto[]>('/ledger/payroll/loans', undefined, signal),
  });
  if (query.isError) return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  if (!query.data) return <Loading />;
  const active = query.data.filter((l) => l.status === 'active');
  return (
    <Card className="overflow-hidden">
      {query.data.length === 0 ? (
        <EmptyState title="No loans or advances" description="Record a staff loan or salary advance when it is paid out. Each payroll run deducts the monthly repayment until it is cleared." />
      ) : (
        <LoanTable rows={query.data} showEmployee footer={[['Balance owed by staff', '', '', '', '', ghs(active.reduce((t, l) => t + Number(l.balance), 0)), '', '']]} />
      )}
    </Card>
  );
}

function LoanTable({ rows, showEmployee, footer }: { rows: EmployeeLoanDto[]; showEmployee: boolean; footer?: ReactNode[][] }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [cancel, setCancel] = useState<EmployeeLoanDto | null>(null);
  return (
    <>
      <LedgerTable
        caption="Loans and advances"
        rows={rows}
        rowKey={(l) => l.id}
        footer={footer}
        columns={[
          ...(showEmployee ? [{ key: 'e', header: 'Employee', cell: (l: EmployeeLoanDto) => `${l.employeeNumber} ${l.employeeName}` }] : []),
          { key: 'k', header: 'Kind', cell: (l) => LOAN_KIND_LABELS[l.kind] },
          { key: 'd', header: 'Paid out', cell: (l) => formatDate(l.date) },
          { key: 'a', header: 'Amount', align: 'right', cell: (l) => ghs(l.amount) },
          { key: 'm', header: 'A month', align: 'right', cell: (l) => `${ghs(l.monthlyRepayment)} from ${monthLabel(l.firstMonth)}` },
          { key: 'b', header: 'Balance', align: 'right', cell: (l) => ghs(l.balance) },
          {
            key: 's',
            header: 'Status',
            cell: (l) => (l.status === 'active' ? <Badge tone="info">Being repaid</Badge> : l.status === 'cleared' ? <Badge tone="success">Cleared</Badge> : <Badge>Cancelled</Badge>),
          },
          {
            key: 'x',
            header: '',
            align: 'right',
            cell: (l) =>
              l.canCancel && (
                <Button variant="ghost" size="sm" onClick={() => setCancel(l)}>
                  <Ban aria-hidden /> Cancel
                </Button>
              ),
          },
        ]}
      />
      {cancel && (
        <ReasonDialog
          open
          onOpenChange={(o) => !o && setCancel(null)}
          title={`Cancel this ${LOAN_KIND_LABELS[cancel.kind].toLowerCase()}?`}
          description="Its journal is reversed and any draft run stops deducting it. Only a loan nothing has been repaid on can be cancelled."
          label="Why"
          confirmLabel="Cancel it"
          destructive
          onConfirm={async (reason) => {
            await run(() => api.post(`/ledger/payroll/loans/${cancel.id}/cancel`, { reason }), { success: 'Loan cancelled' });
            refresh(queryClient);
            setCancel(null);
          }}
        />
      )}
    </>
  );
}

function LoanDialog({ open, employeeId, onOpenChange }: { open: boolean; employeeId: string | null; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const employees = useEmployees();
  const banks = useBankAccountOptions();
  const thisMonth = todayIso().slice(0, 7);
  const empty = (): EmployeeLoanInput => ({ employeeId: employeeId ?? '', kind: 'advance', date: todayIso(), amount: '', monthlyRepayment: '', firstMonth: thisMonth, paidFromAccountId: '', note: '' });
  const [value, setValue] = useState<EmployeeLoanInput>(empty);
  useEffect(() => {
    if (open) setValue(empty());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  }, [open, employeeId]);
  const set = (patch: Partial<EmployeeLoanInput>) => setValue((v) => ({ ...v, ...patch }));
  const months = Number(value.amount) > 0 && Number(value.monthlyRepayment) > 0 ? Math.ceil(Number(value.amount) / Number(value.monthlyRepayment)) : null;
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={Boolean(value.amount)} size="md" title="Loan or salary advance">
      <DialogBody>
        <p className="mb-4 text-sm text-ink-muted">Record it when the money is paid out. Each payroll run from the first month deducts the repayment until the balance is cleared.</p>
        <FormGrid>
          <Field label="Employee" required className="sm:col-span-2">
            <NativeSelect value={value.employeeId} onChange={(e) => set({ employeeId: e.target.value })}>
              <option value="">Choose an employee</option>
              {(employees.data ?? [])
                .filter((e) => e.active)
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} ({e.number})
                  </option>
                ))}
            </NativeSelect>
          </Field>
          <Field label="Kind" required>
            <NativeSelect value={value.kind} onChange={(e) => set({ kind: e.target.value as LoanKind })}>
              {LOAN_KINDS.map((k) => (
                <option key={k} value={k}>
                  {LOAN_KIND_LABELS[k]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Date paid" required>
            <Input type="date" value={value.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label="Amount (GHS)" required>
            <Input inputMode="decimal" value={String(value.amount)} onChange={(e) => set({ amount: e.target.value })} />
          </Field>
          <Field label="Repayment a month (GHS)" required hint={months ? `Repaid over ${months} ${months === 1 ? 'month' : 'months'}.` : undefined}>
            <Input inputMode="decimal" value={String(value.monthlyRepayment)} onChange={(e) => set({ monthlyRepayment: e.target.value })} />
          </Field>
          <Field label="First month repaid" required>
            <Input type="month" value={value.firstMonth} onChange={(e) => set({ firstMonth: e.target.value })} />
          </Field>
          <Field label="Paid from" required>
            <NativeSelect value={value.paidFromAccountId} onChange={(e) => set({ paidFromAccountId: e.target.value })}>
              <option value="">Choose a bank or cash account</option>
              {(banks.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {accountLabel(b)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Note" className="sm:col-span-2">
            <Input value={value.note ?? ''} onChange={(e) => set({ note: e.target.value })} />
          </Field>
        </FormGrid>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button
          disabled={!value.employeeId || !value.paidFromAccountId}
          onClick={async () => {
            try {
              await run(() => api.post('/ledger/payroll/loans', value), { success: `${LOAN_KIND_LABELS[value.kind]} recorded` });
              refresh(queryClient);
              onOpenChange(false);
            } catch {
              // The error dialog already explained the failure.
            }
          }}
        >
          Record
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

