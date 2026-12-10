import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Link } from 'react-router';
import { Ban, BookOpenCheck, CheckCircle2, HandCoins, PackageCheck, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { z } from 'zod';
import {
  PROFORMA_CURRENCIES,
  SUPPLIER_BILL_STATUS_LABELS,
  SUPPLIER_BILL_STATUSES,
  supplierBillInputSchema,
  toDecimal,
  type BillableGoodsDto,
  type SupplierBillDto,
  type SupplierBillInput,
  type SupplierBillStatus,
  type SupplierCreditDto,
  type SupplierPaymentDto,
} from '@tsm/shared';
import { CellLink, DataTable, FilterSelect } from '@/components/app/DataTable';
import { ConfirmDialog, FormDialog, ReasonDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { DetailList, RecordModal } from '@/components/app/RecordModal';
import { useOpenParam } from '@/components/app/useOpenParam';
import { useTableState } from '@/components/app/useTableState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { api, errorMessage } from '@/lib/api';
import { formatDate, formatDateTime, todayIso } from '@/lib/format';
import { useBranchOptions, useListQuery } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { zodForm } from '@/lib/zodForm';
import { LedgerTable } from './LedgerTable';
import { accountLabel, inCurrency, useBankAccountOptions, useLedgerAccountOptions, useLedgerParties } from './ledgerData';

const BILL_TONE: Record<SupplierBillStatus, 'neutral' | 'warning' | 'success' | 'info' | 'danger'> = {
  draft: 'neutral',
  approved: 'info',
  part_paid: 'warning',
  paid: 'success',
  void: 'danger',
};

export function BillStatusBadge({ bill }: { bill: Pick<SupplierBillDto, 'status' | 'daysOverdue'> }) {
  if (bill.daysOverdue > 0) {
    return (
      <Badge tone="danger" dot>
        Overdue {bill.daysOverdue} {bill.daysOverdue === 1 ? 'day' : 'days'}
      </Badge>
    );
  }
  return (
    <Badge tone={BILL_TONE[bill.status]} dot>
      {SUPPLIER_BILL_STATUS_LABELS[bill.status]}
    </Badge>
  );
}

const refreshBooks = (queryClient: ReturnType<typeof useQueryClient>) => void queryClient.invalidateQueries({ queryKey: qk.ledger });

// ── Bills ─────────────────────────────────────────────────────────────────────

export function BillsPage() {
  const state = useTableState(['status', 'overdue', 'supplierId'], { sort: 'dueDate:asc' });
  const result = useListQuery<SupplierBillDto>([...qk.ledger, 'bills'], '/ledger/bills', state.query);
  const parties = useLedgerParties();
  const [viewId, setViewId, closeView] = useOpenParam();
  const [form, setForm] = useState<{ open: boolean; bill: SupplierBillDto | null }>({ open: false, bill: null });
  const [pay, setPay] = useState<PaymentPreset | null>(null);

  const columns: ColumnDef<SupplierBillDto>[] = [
    {
      id: 'number',
      header: 'Bill',
      cell: ({ row }) => (
        <div>
          <CellLink onClick={() => setViewId(row.original.id)}>{row.original.number}</CellLink>
          <div className="text-xs text-ink-subtle">Invoice {row.original.supplierInvoiceNo}</div>
        </div>
      ),
    },
    { id: 'supplier', header: 'Supplier', cell: ({ row }) => row.original.supplierName },
    {
      id: 'due',
      header: 'Due',
      cell: ({ row }) => (
        <div>
          <div>{formatDate(row.original.dueDate)}</div>
          <div className="text-xs text-ink-subtle">Billed {formatDate(row.original.billDate)}</div>
        </div>
      ),
    },
    { id: 'total', header: 'Total', meta: { align: 'right', headerClassName: 'text-right' }, cell: ({ row }) => inCurrency(row.original.total, row.original.currency) },
    {
      id: 'balance',
      header: 'Owing',
      meta: { align: 'right', headerClassName: 'text-right' },
      cell: ({ row }) => (Number(row.original.balance) ? inCurrency(row.original.balance, row.original.currency) : '—'),
    },
    { id: 'status', header: 'Status', cell: ({ row }) => <BillStatusBadge bill={row.original} /> },
  ];

  return (
    <>
      <PageHeader
        title="Supplier Bills"
        description="Suppliers’ invoices and when they fall due. A bill for goods confirms what the goods receipt already owed; a bill for services or equipment posts to its own account when approved."
        actions={
          <Button onClick={() => setForm({ open: true, bill: null })}>
            <Plus aria-hidden /> New bill
          </Button>
        }
      />
      <DataTable
        columns={columns}
        result={result}
        state={state}
        getRowId={(b) => b.id}
        onRowClick={(b) => setViewId(b.id)}
        caption="Supplier bills"
        searchPlaceholder="Search bill, invoice number or supplier"
        filters={
          <>
            <FilterSelect
              label="Status"
              value={state.filters.status}
              onChange={(v) => state.setFilter('status', v)}
              options={SUPPLIER_BILL_STATUSES.map((s) => ({ value: s, label: SUPPLIER_BILL_STATUS_LABELS[s] }))}
            />
            <FilterSelect
              label="Due"
              value={state.filters.overdue}
              onChange={(v) => state.setFilter('overdue', v)}
              options={[{ value: 'true', label: 'Overdue only' }]}
            />
            <FilterSelect
              label="Supplier"
              value={state.filters.supplierId}
              onChange={(v) => state.setFilter('supplierId', v)}
              options={(parties.data?.suppliers ?? []).map((s) => ({ value: s.id, label: s.name }))}
            />
          </>
        }
        emptyTitle="No supplier bills yet"
        emptyDescription="Enter a supplier’s invoice when it arrives. Goods already received can be billed straight from their purchase."
      />
      <BillView
        id={viewId}
        onClose={closeView}
        onEdit={(bill) => setForm({ open: true, bill })}
        onPay={(bill) => setPay({ supplierId: bill.supplierId, currency: bill.currency, billId: bill.id, amount: bill.balance })}
      />
      <BillFormDialog open={form.open} bill={form.bill} onOpenChange={(open) => setForm((f) => ({ ...f, open }))} onSaved={(b) => setViewId(b.id)} />
      <SupplierPaymentDialog preset={pay} onClose={() => setPay(null)} />
    </>
  );
}

function BillView({
  id,
  onClose,
  onEdit,
  onPay,
}: {
  id: string | null;
  onClose: () => void;
  onEdit: (bill: SupplierBillDto) => void;
  onPay: (bill: SupplierBillDto) => void;
}) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [confirm, setConfirm] = useState<'approve' | 'delete' | 'void' | 'credit' | null>(null);
  const query = useQuery({
    queryKey: [...qk.ledger, 'bill', id],
    queryFn: ({ signal }) => api.get<SupplierBillDto>(`/ledger/bills/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
  const b = query.data;
  const act = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await run(fn, { success });
      refreshBooks(queryClient);
    } catch {
      // The error dialog already explained the failure.
    }
  };
  const open = b && (b.status === 'approved' || b.status === 'part_paid');

  return (
    <>
      <RecordModal
        open={Boolean(id)}
        onOpenChange={(o) => !o && onClose()}
        title={b ? `${b.supplierName}: invoice ${b.supplierInvoiceNo}` : 'Supplier bill'}
        reference={b?.number}
        status={b && <BillStatusBadge bill={b} />}
        subtitle={b && `Billed ${formatDate(b.billDate)} · due ${formatDate(b.dueDate)}`}
        loading={query.isPending && Boolean(id)}
        error={query.isError ? errorMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        actions={
          b && (
            <>
              {b.status === 'draft' && (
                <>
                  <Button variant="secondary" onClick={() => { onClose(); onEdit(b); }}>
                    <Pencil aria-hidden /> Edit
                  </Button>
                  <Button variant="secondary" onClick={() => setConfirm('delete')}>
                    <Trash2 aria-hidden /> Delete
                  </Button>
                  <Button onClick={() => setConfirm('approve')}>
                    <CheckCircle2 aria-hidden /> Approve
                  </Button>
                </>
              )}
              {open && (
                <>
                  <Button onClick={() => onPay(b)}>
                    <HandCoins aria-hidden /> Pay
                  </Button>
                  <Button variant="secondary" onClick={() => setConfirm('credit')}>
                    Use credit
                  </Button>
                </>
              )}
              {b.status !== 'draft' && b.status !== 'void' && b.allocations.length === 0 && (
                <Button variant="secondary" onClick={() => setConfirm('void')}>
                  <Ban aria-hidden /> Void
                </Button>
              )}
              {b.entryId && (
                <Button variant="secondary" asChild>
                  <Link to={`/accounting/journals?open=${b.entryId}`}>
                    <BookOpenCheck aria-hidden /> Journal
                  </Link>
                </Button>
              )}
            </>
          )
        }
        tabs={
          b
            ? [
                {
                  value: 'lines',
                  label: 'Lines',
                  content: (
                    <LedgerTable
                      caption="Bill lines"
                      rows={b.lines}
                      rowKey={(l) => l.id}
                      columns={[
                        {
                          key: 'item',
                          header: 'Item',
                          cell: (l) => (
                            <div>
                              <div className="font-medium">{l.description}</div>
                              <div className="text-xs text-ink-subtle">{l.kind === 'goods' ? `Goods on ${b.purchaseNumber ?? 'the purchase'}` : l.accountLabel}</div>
                            </div>
                          ),
                        },
                        { key: 'qty', header: 'Quantity', align: 'right', cell: (l) => Number(l.quantity) },
                        { key: 'price', header: 'Unit price', align: 'right', cell: (l) => inCurrency(l.unitPrice, b.currency) },
                        { key: 'amount', header: 'Amount', align: 'right', cell: (l) => inCurrency(l.amount, b.currency) },
                      ]}
                      footer={[
                        ['Subtotal', '', '', inCurrency(b.subtotal, b.currency)],
                        [`Tax at ${Number(b.taxRate)}%`, '', '', inCurrency(b.taxAmount, b.currency)],
                        ['Total', '', '', inCurrency(b.total, b.currency)],
                        ['Paid', '', '', inCurrency(b.amountPaid, b.currency)],
                        ['Owing', '', '', inCurrency(b.balance, b.currency)],
                      ]}
                    />
                  ),
                },
                {
                  value: 'payments',
                  label: `Payments (${b.allocations.length})`,
                  content: b.allocations.length ? (
                    <LedgerTable
                      caption="Payments set against this bill"
                      rows={b.allocations}
                      rowKey={(a) => a.id}
                      columns={[
                        { key: 'date', header: 'Date', cell: (a) => formatDate(a.date) },
                        {
                          key: 'payment',
                          header: 'From',
                          cell: (a) =>
                            a.paymentId ? (
                              <Link to={`/accounting/supplier-payments?open=${a.paymentId}`} className="text-accent hover:underline">
                                Payment {a.paymentNumber}
                              </Link>
                            ) : (
                              'Earlier credit in the books'
                            ),
                        },
                        { key: 'amount', header: 'Amount', align: 'right', cell: (a) => inCurrency(a.amount, b.currency) },
                      ]}
                    />
                  ) : (
                    <p className="text-sm text-ink-muted">Nothing paid on this bill yet.</p>
                  ),
                },
                {
                  value: 'details',
                  label: 'Details',
                  content: (
                    <DetailList
                      items={[
                        { label: 'Supplier invoice', value: b.supplierInvoiceNo },
                        { label: 'Purchase', value: b.purchaseNumber },
                        { label: 'Currency', value: b.currency },
                        { label: 'In the books at', value: b.status !== 'draft' && b.currency !== 'GHS' ? inCurrency(b.baseTotal, 'GHS') : null },
                        { label: 'Notes', value: b.notes },
                        { label: 'Created', value: formatDateTime(b.createdAt) },
                        { label: 'Approved', value: b.approvedAt ? formatDateTime(b.approvedAt) : null },
                        { label: 'Voided', value: b.voidedAt ? `${formatDateTime(b.voidedAt)}: ${b.voidReason ?? ''}` : null },
                      ]}
                    />
                  ),
                },
              ]
            : []
        }
      />
      <ConfirmDialog
        open={confirm === 'approve'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Approve this bill?"
        description="It is then owed to the supplier and posts to the books. It can no longer be edited, only voided."
        confirmLabel="Approve"
        onConfirm={() => b && act(() => api.post(`/ledger/bills/${b.id}/approve`), 'Bill approved')}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this draft bill?"
        description="It was never in the books."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!b) return;
          await act(() => api.delete(`/ledger/bills/${b.id}`), 'Draft bill deleted');
          onClose();
        }}
      />
      <ReasonDialog
        open={confirm === 'void'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Void this bill?"
        description="Its entry is reversed in the books. The bill stays, marked void."
        label="Why is it void?"
        confirmLabel="Void bill"
        destructive
        onConfirm={(reason) => b && act(() => api.post(`/ledger/bills/${b.id}/void`, { reason }), 'Bill voided')}
      />
      {b && <ApplyCreditDialog open={confirm === 'credit'} bill={b} onClose={() => setConfirm(null)} onDone={() => refreshBooks(queryClient)} />}
    </>
  );
}

type BillFormOutput = z.output<typeof supplierBillInputSchema>;
const blankOther = (): SupplierBillInput['lines'][number] => ({ kind: 'other', accountId: '', purchaseItemId: null, description: '', quantity: '1', unitPrice: '' });

function BillFormDialog({
  open,
  bill,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  bill: SupplierBillDto | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (bill: SupplierBillDto) => void;
}) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const parties = useLedgerParties();
  const accounts = useLedgerAccountOptions();
  const branches = useBranchOptions();
  const initial = (): SupplierBillInput =>
    bill
      ? {
          supplierId: bill.supplierId,
          supplierInvoiceNo: bill.supplierInvoiceNo,
          purchaseId: bill.purchaseId,
          branchId: bill.branchId,
          billDate: bill.billDate,
          dueDate: bill.dueDate,
          currency: bill.currency,
          taxRate: bill.taxRate,
          notes: bill.notes ?? '',
          lines: bill.lines.map((l) => ({
            kind: l.kind,
            purchaseItemId: l.purchaseItemId,
            accountId: l.accountId,
            description: l.description,
            quantity: String(Number(l.quantity)),
            unitPrice: String(Number(l.unitPrice)),
          })),
        }
      : { supplierId: '', supplierInvoiceNo: '', purchaseId: null, branchId: null, billDate: todayIso(), dueDate: '', currency: 'GHS', taxRate: '0', notes: '', lines: [blankOther()] };
  const form = useForm<SupplierBillInput, unknown, BillFormOutput>({ resolver: zodForm(supplierBillInputSchema), defaultValues: initial() });
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const { errors, isDirty } = form.formState;
  useEffect(() => {
    if (open) form.reset(initial());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  }, [open, bill]);

  const supplierId = form.watch('supplierId');
  const purchaseId = form.watch('purchaseId');
  const watched = form.watch('lines');
  const taxRate = form.watch('taxRate');
  const currency = form.watch('currency');
  const billable = useQuery({
    queryKey: [...qk.ledger, 'billable', supplierId],
    queryFn: ({ signal }) => api.get<BillableGoodsDto[]>('/ledger/bills/billable', { supplierId }, signal),
    enabled: open && Boolean(supplierId),
  });
  // Editing a draft: its own purchase may no longer show as billable, so ask for it directly.
  const ownPurchase = useQuery({
    queryKey: [...qk.ledger, 'billable', 'purchase', purchaseId],
    queryFn: ({ signal }) => api.get<BillableGoodsDto>(`/ledger/bills/billable/${purchaseId}`, undefined, signal),
    enabled: open && Boolean(purchaseId),
  });
  const purchases = useMemo(() => {
    const list = billable.data ?? [];
    return ownPurchase.data && !list.some((p) => p.purchaseId === ownPurchase.data.purchaseId) ? [ownPurchase.data, ...list] : list;
  }, [billable.data, ownPurchase.data]);
  const purchase = purchases.find((p) => p.purchaseId === purchaseId);

  const addReceived = () => {
    if (!purchase) return;
    const others = (form.getValues('lines') ?? []).filter((l) => l.kind === 'other' && (l.accountId || l.unitPrice));
    const goods = purchase.items
      .filter((i) => Number(i.unbilled) > 0)
      .map((i) => ({
        kind: 'goods' as const,
        purchaseItemId: i.purchaseItemId,
        accountId: null,
        description: i.name,
        quantity: String(Number(i.unbilled)),
        unitPrice: String(Number(i.unitCost)),
      }));
    lines.replace([...goods, ...others]);
    form.setValue('currency', purchase.currency, { shouldDirty: true });
    form.setValue('taxRate', String(Number(purchase.taxRate)), { shouldDirty: true });
    form.setValue('branchId', purchase.branchId, { shouldDirty: true });
  };

  const subtotal = watched.reduce((s, l) => s.plus(toDecimal(l.quantity || 0).mul(toDecimal(l.unitPrice || 0)).toDecimalPlaces(2)), toDecimal(0));
  const tax = watched.reduce(
    (s, l) => s.plus(toDecimal(l.quantity || 0).mul(toDecimal(l.unitPrice || 0)).toDecimalPlaces(2).mul(toDecimal(taxRate || 0)).div(100).toDecimalPlaces(2)),
    toDecimal(0),
  );

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const saved = await run(
        () => (bill ? api.put<SupplierBillDto>(`/ledger/bills/${bill.id}`, values) : api.post<SupplierBillDto>('/ledger/bills', values)),
        { success: 'Bill saved as a draft' },
      );
      onOpenChange(false);
      refreshBooks(queryClient);
      if (saved) onSaved(saved);
    } catch {
      // The error dialog already explained the failure.
    }
  });
  const linesError = errors.lines as { message?: string; root?: { message?: string } } | undefined;

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={isDirty} size="xl" title={bill ? `Edit ${bill.number}` : 'New supplier bill'}>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          <FormGrid>
            <Field label="Supplier" error={errors.supplierId?.message} required>
              <NativeSelect {...form.register('supplierId', { onChange: () => form.setValue('purchaseId', null) })}>
                <option value="">Choose a supplier</option>
                {(parties.data?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Supplier’s invoice number" error={errors.supplierInvoiceNo?.message} required>
              <Input {...form.register('supplierInvoiceNo')} />
            </Field>
            <Field label="Bill date" error={errors.billDate?.message} required>
              <Input type="date" {...form.register('billDate')} />
            </Field>
            <Field label="Due date" hint="Leave empty to use the supplier’s payment terms." error={errors.dueDate?.message}>
              <Input type="date" {...form.register('dueDate')} />
            </Field>
            <Field label="Currency" error={errors.currency?.message} required>
              <NativeSelect {...form.register('currency')} disabled={Boolean(purchase)}>
                {PROFORMA_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Tax rate (%)" hint="Charged on every line." error={errors.taxRate?.message}>
              <Input inputMode="decimal" {...form.register('taxRate')} />
            </Field>
            <Field label="Purchase (for goods)" hint={supplierId && !purchases.length ? 'No received goods waiting for a bill.' : undefined}>
              <NativeSelect value={purchaseId ?? ''} onChange={(e) => form.setValue('purchaseId', e.target.value || null, { shouldDirty: true })} disabled={!supplierId}>
                <option value="">No goods on this bill</option>
                {purchases.map((p) => (
                  <option key={p.purchaseId} value={p.purchaseId}>
                    {p.number} ({p.currency})
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Branch">
              <NativeSelect value={form.watch('branchId') ?? ''} onChange={(e) => form.setValue('branchId', e.target.value || null, { shouldDirty: true })}>
                <option value="">Whole company</option>
                {(branches.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </FormGrid>

          {purchase && (
            <div className="mt-4 rounded-2xl border border-border p-3 text-sm">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">Goods on {purchase.number}</span>
                <Button type="button" size="sm" variant="secondary" onClick={addReceived}>
                  <PackageCheck aria-hidden /> Bill everything received
                </Button>
              </div>
              <LedgerTable
                caption="Ordered, received and billed"
                rows={purchase.items}
                rowKey={(i) => i.purchaseItemId}
                columns={[
                  { key: 'name', header: 'Item', cell: (i) => i.name },
                  { key: 'ordered', header: 'Ordered', align: 'right', cell: (i) => `${Number(i.ordered)} ${i.unit}` },
                  { key: 'received', header: 'Received', align: 'right', cell: (i) => Number(i.received) },
                  { key: 'billed', header: 'Billed', align: 'right', cell: (i) => Number(i.billed) },
                  { key: 'cost', header: 'Received at', align: 'right', cell: (i) => inCurrency(i.unitCost, purchase.currency) },
                ]}
              />
            </div>
          )}

          <div className="mt-5 space-y-2">
            <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,2fr)_6rem_8rem_2.25rem] gap-2 px-1 text-xs font-medium text-ink-subtle md:grid">
              <span>Account or goods</span>
              <span>Description</span>
              <span className="text-right">Quantity</span>
              <span className="text-right">Unit price</span>
              <span />
            </div>
            {lines.fields.map((field, i) => {
              const goods = watched[i]?.kind === 'goods';
              return (
                <div key={field.id} className="grid grid-cols-2 items-start gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_6rem_8rem_2.25rem]">
                  {goods ? (
                    <div className="col-span-2 flex h-10 items-center rounded-xl border border-border bg-surface-muted px-3 text-sm md:col-span-1">Goods received</div>
                  ) : (
                    <div className="col-span-2 md:col-span-1">
                      <NativeSelect aria-label={`Line ${i + 1} account`} {...form.register(`lines.${i}.accountId`)}>
                        <option value="">Choose an account</option>
                        {(accounts.data ?? [])
                          .filter((a) => a.group !== 'bank_cash' && a.systemKey !== 'payables' && a.systemKey !== 'receivables')
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {accountLabel(a)}
                            </option>
                          ))}
                      </NativeSelect>
                      {errors.lines?.[i]?.accountId && <p className="mt-1 text-xs text-danger">{errors.lines[i]?.accountId?.message}</p>}
                    </div>
                  )}
                  <Input aria-label={`Line ${i + 1} description`} className="col-span-2 md:col-span-1" readOnly={goods} {...form.register(`lines.${i}.description`)} />
                  <Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className="text-right" {...form.register(`lines.${i}.quantity`)} />
                  <Input aria-label={`Line ${i + 1} unit price`} inputMode="decimal" className="text-right" {...form.register(`lines.${i}.unitPrice`)} />
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${i + 1}`} disabled={lines.fields.length <= 1} onClick={() => lines.remove(i)}>
                    <X aria-hidden />
                  </Button>
                </div>
              );
            })}
            <Button type="button" variant="secondary" size="sm" onClick={() => lines.append(blankOther())}>
              <Plus aria-hidden /> Add a service or other line
            </Button>
            {(linesError?.message || linesError?.root?.message) && <p className="text-sm text-danger">{linesError.message ?? linesError.root?.message}</p>}
            <div className="ml-auto max-w-xs space-y-1 pt-2 text-sm tabular">
              <div className="flex justify-between">
                <span className="text-ink-muted">Subtotal</span>
                <span>{inCurrency(subtotal.toFixed(2), currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">Tax</span>
                <span>{inCurrency(tax.toFixed(2), currency)}</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Total</span>
                <span>{inCurrency(subtotal.plus(tax).toFixed(2), currency)}</span>
              </div>
            </div>
          </div>
          <Field label="Notes" className="mt-4">
            <Input {...form.register('notes')} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">Save draft</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function ApplyCreditDialog({ open, bill, onClose, onDone }: { open: boolean; bill: SupplierBillDto; onClose: () => void; onDone: () => void }) {
  const { run } = useOperation();
  const credit = useQuery({
    queryKey: [...qk.ledger, 'supplier-credit', bill.supplierId],
    queryFn: ({ signal }) => api.get<SupplierCreditDto>(`/ledger/suppliers/${bill.supplierId}/credit`, undefined, signal),
    enabled: open,
  });
  const [source, setSource] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const options = useMemo(() => {
    const list = (credit.data?.payments ?? [])
      .filter((p) => p.currency === bill.currency)
      .map((p) => ({ value: p.id, label: `Payment ${p.number} (${formatDate(p.date)}): ${inCurrency(p.unallocated, p.currency)} left`, max: p.unallocated }));
    if (bill.currency === 'GHS' && Number(credit.data?.accountCredit ?? 0) > 0) {
      list.push({ value: 'account', label: `Earlier credit in the books: ${inCurrency(credit.data!.accountCredit, 'GHS')}`, max: credit.data!.accountCredit });
    }
    return list;
  }, [credit.data, bill.currency]);
  useEffect(() => {
    if (!open) return;
    setDate(todayIso());
    setSource('');
    setAmount('');
  }, [open]);
  const chosen = options.find((o) => o.value === source);
  useEffect(() => {
    if (chosen) setAmount(String(Math.min(Number(chosen.max), Number(bill.balance)).toFixed(2)));
  }, [chosen, bill.balance]);

  const submit = async () => {
    try {
      await run(() => api.post(`/ledger/bills/${bill.id}/apply-credit`, { paymentId: source === 'account' ? null : source, amount, date }), { success: 'Credit set against the bill' });
      onDone();
      onClose();
    } catch {
      // The error dialog already explained the failure.
    }
  };

  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} isDirty={false} size="md" title={`Use credit on ${bill.number}`}>
      <DialogBody>
        {credit.isPending ? (
          <p className="text-sm text-ink-muted">Looking up the supplier’s credit…</p>
        ) : options.length === 0 ? (
          <p className="text-sm text-ink-muted">{bill.supplierName} has no credit in {bill.currency} to use.</p>
        ) : (
          <FormGrid>
            <Field label="Credit to use" className="sm:col-span-2">
              <NativeSelect value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">Choose</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={`Amount (${bill.currency})`}>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Date">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </FormGrid>
        )}
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button onClick={() => void submit()} disabled={!source || !Number(amount)}>
          Use credit
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

// ── Supplier payments ─────────────────────────────────────────────────────────

export interface PaymentPreset {
  supplierId?: string;
  currency?: string;
  billId?: string;
  amount?: string;
}

export function SupplierPaymentsPage() {
  const state = useTableState(['status', 'supplierId'], { sort: 'paymentDate:desc' });
  const result = useListQuery<SupplierPaymentDto>([...qk.ledger, 'supplier-payments'], '/ledger/supplier-payments', state.query);
  const parties = useLedgerParties();
  const [viewId, setViewId, closeView] = useOpenParam();
  const [pay, setPay] = useState<PaymentPreset | null>(null);

  const columns: ColumnDef<SupplierPaymentDto>[] = [
    {
      id: 'number',
      header: 'Payment',
      cell: ({ row }) => (
        <div>
          <CellLink onClick={() => setViewId(row.original.id)}>{row.original.number}</CellLink>
          <div className="text-xs text-ink-subtle">{formatDate(row.original.paymentDate)}</div>
        </div>
      ),
    },
    { id: 'supplier', header: 'Supplier', cell: ({ row }) => row.original.supplierName },
    { id: 'account', header: 'Paid from', cell: ({ row }) => row.original.accountLabel },
    { id: 'amount', header: 'Amount', meta: { align: 'right', headerClassName: 'text-right' }, cell: ({ row }) => inCurrency(row.original.amount, row.original.currency) },
    {
      id: 'unallocated',
      header: 'Not set against bills',
      meta: { align: 'right', headerClassName: 'text-right' },
      cell: ({ row }) => (Number(row.original.unallocated) ? inCurrency(row.original.unallocated, row.original.currency) : '—'),
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) =>
        row.original.status === 'void' ? (
          <Badge tone="danger">Void</Badge>
        ) : (
          <Badge tone="success" dot>
            Posted
          </Badge>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Supplier Payments"
        description="Money paid to suppliers, set against their bills. Money paid beyond the bills ticked stays as credit with the supplier for the next bill."
        actions={
          <Button onClick={() => setPay({})}>
            <Plus aria-hidden /> Pay a supplier
          </Button>
        }
      />
      <DataTable
        columns={columns}
        result={result}
        state={state}
        getRowId={(p) => p.id}
        onRowClick={(p) => setViewId(p.id)}
        caption="Supplier payments"
        searchPlaceholder="Search number, reference or supplier"
        filters={
          <FilterSelect
            label="Supplier"
            value={state.filters.supplierId}
            onChange={(v) => state.setFilter('supplierId', v)}
            options={(parties.data?.suppliers ?? []).map((s) => ({ value: s.id, label: s.name }))}
          />
        }
        emptyTitle="No supplier payments yet"
        emptyDescription="Record money paid to a supplier here, and choose the bills it pays."
      />
      <PaymentView id={viewId} onClose={closeView} />
      <SupplierPaymentDialog preset={pay} onClose={() => setPay(null)} onSaved={(p) => setViewId(p.id)} />
    </>
  );
}

function PaymentView({ id, onClose }: { id: string | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [voiding, setVoiding] = useState(false);
  const query = useQuery({
    queryKey: [...qk.ledger, 'supplier-payment', id],
    queryFn: ({ signal }) => api.get<SupplierPaymentDto>(`/ledger/supplier-payments/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
  const p = query.data;
  return (
    <>
      <RecordModal
        open={Boolean(id)}
        onOpenChange={(o) => !o && onClose()}
        title={p ? `${p.supplierName}: ${inCurrency(p.amount, p.currency)}` : 'Supplier payment'}
        reference={p?.number}
        status={p && (p.status === 'void' ? <Badge tone="danger">Void</Badge> : <Badge tone="success" dot>Posted</Badge>)}
        subtitle={p && `${formatDate(p.paymentDate)} · from ${p.accountLabel}`}
        loading={query.isPending && Boolean(id)}
        error={query.isError ? errorMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        actions={
          p && (
            <>
              {p.status === 'posted' && (
                <Button variant="secondary" onClick={() => setVoiding(true)}>
                  <Ban aria-hidden /> Void
                </Button>
              )}
              {p.entryId && (
                <Button variant="secondary" asChild>
                  <Link to={`/accounting/journals?open=${p.entryId}`}>
                    <BookOpenCheck aria-hidden /> Journal
                  </Link>
                </Button>
              )}
            </>
          )
        }
        tabs={
          p
            ? [
                {
                  value: 'bills',
                  label: 'Bills paid',
                  content: (
                    <div className="space-y-3">
                      {p.allocations.length ? (
                        <LedgerTable
                          caption="Bills this payment settles"
                          rows={p.allocations}
                          rowKey={(a) => a.id}
                          columns={[
                            {
                              key: 'bill',
                              header: 'Bill',
                              cell: (a) => (
                                <Link to={`/accounting/bills?open=${a.billId}`} className="text-accent hover:underline">
                                  {a.billNumber} (invoice {a.supplierInvoiceNo})
                                </Link>
                              ),
                            },
                            { key: 'date', header: 'Date', cell: (a) => formatDate(a.date) },
                            { key: 'amount', header: 'Amount', align: 'right', cell: (a) => inCurrency(a.amount, p.currency) },
                          ]}
                        />
                      ) : (
                        <p className="text-sm text-ink-muted">Not set against any bill.</p>
                      )}
                      {Number(p.unallocated) > 0 && (
                        <p className="rounded-2xl bg-info/10 p-3 text-sm">
                          {inCurrency(p.unallocated, p.currency)} is credit with {p.supplierName}. Use it from a bill’s “Use credit” button.
                        </p>
                      )}
                    </div>
                  ),
                },
                {
                  value: 'details',
                  label: 'Details',
                  content: (
                    <DetailList
                      items={[
                        { label: 'Reference', value: p.reference },
                        { label: 'Paid from', value: p.accountLabel },
                        { label: 'Notes', value: p.notes },
                        { label: 'Recorded', value: formatDateTime(p.createdAt) },
                        { label: 'Void', value: p.voidReason },
                      ]}
                    />
                  ),
                },
              ]
            : []
        }
      />
      <ReasonDialog
        open={voiding}
        onOpenChange={setVoiding}
        title="Void this payment?"
        description="Its entry is reversed, and the bills it paid are owing again."
        label="Why is it void?"
        confirmLabel="Void payment"
        destructive
        onConfirm={async (reason) => {
          if (!p) return;
          try {
            await run(() => api.post(`/ledger/supplier-payments/${p.id}/void`, { reason }), { success: 'Payment voided' });
            refreshBooks(queryClient);
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
    </>
  );
}

export function SupplierPaymentDialog({ preset, onClose, onSaved }: { preset: PaymentPreset | null; onClose: () => void; onSaved?: (p: SupplierPaymentDto) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const parties = useLedgerParties();
  const banks = useBankAccountOptions();
  const open = preset !== null;
  const [supplierId, setSupplierId] = useState('');
  const [date, setDate] = useState(todayIso());
  const [accountId, setAccountId] = useState('');
  const [currency, setCurrency] = useState('GHS');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [alloc, setAlloc] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!preset) return;
    setSupplierId(preset.supplierId ?? '');
    setCurrency(preset.currency ?? 'GHS');
    setAmount(preset.amount ? String(Number(preset.amount).toFixed(2)) : '');
    setAlloc(preset.billId && preset.amount ? { [preset.billId]: String(Number(preset.amount).toFixed(2)) } : {});
    setDate(todayIso());
    setReference('');
    setNotes('');
  }, [preset]);

  const bills = useQuery({
    queryKey: [...qk.ledger, 'bills', 'open', supplierId],
    queryFn: ({ signal }) => api.get<SupplierBillDto[]>('/ledger/bills', { supplierId, open: 'true', pageSize: 100 }, signal),
    enabled: open && Boolean(supplierId),
  });
  const openBills = (bills.data ?? []).filter((b) => b.currency === currency).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const allocated = Object.values(alloc).reduce((s, v) => s.plus(toDecimal(v || 0)), toDecimal(0));
  const left = toDecimal(amount || 0).minus(allocated);

  /** Spread the amount over the bills, oldest due first. */
  const spread = () => {
    let rest = toDecimal(amount || 0);
    const next: Record<string, string> = {};
    for (const b of openBills) {
      if (rest.lte(0)) break;
      const take = toDecimal(b.balance).lt(rest) ? toDecimal(b.balance) : rest;
      next[b.id] = take.toFixed(2);
      rest = rest.minus(take);
    }
    setAlloc(next);
  };

  const submit = async () => {
    try {
      const saved = await run(
        () =>
          api.post<SupplierPaymentDto>('/ledger/supplier-payments', {
            supplierId,
            paymentDate: date,
            accountId,
            currency,
            amount,
            reference,
            notes,
            allocations: Object.entries(alloc)
              .filter(([, v]) => Number(v) > 0)
              .map(([billId, v]) => ({ billId, amount: v })),
          }),
        { success: 'Payment recorded' },
      );
      refreshBooks(queryClient);
      onClose();
      if (saved) onSaved?.(saved);
    } catch {
      // The error dialog already explained the failure.
    }
  };

  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} isDirty={Boolean(amount)} size="xl" title="Pay a supplier">
      <DialogBody>
        <FormGrid>
          <Field label="Supplier" required>
            <NativeSelect
              value={supplierId}
              onChange={(e) => {
                setSupplierId(e.target.value);
                setAlloc({});
              }}
            >
              <option value="">Choose a supplier</option>
              {(parties.data?.suppliers ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Date paid" required>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Paid from" required>
            <NativeSelect value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Choose a bank or cash account</option>
              {(banks.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(a)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Currency" required>
            <NativeSelect
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                setAlloc({});
              }}
            >
              {PROFORMA_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Amount paid" required>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Reference" hint="Cheque or transfer number.">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </FormGrid>

        <div className="mt-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Bills it pays</h3>
            <Button type="button" size="sm" variant="secondary" onClick={spread} disabled={!openBills.length || !Number(amount)}>
              Oldest first
            </Button>
          </div>
          {!supplierId ? (
            <p className="text-sm text-ink-muted">Choose the supplier to see their bills.</p>
          ) : bills.isPending ? (
            <p className="text-sm text-ink-muted">Loading bills…</p>
          ) : openBills.length === 0 ? (
            <p className="text-sm text-ink-muted">No approved bills in {currency} are owing. The whole payment stays as credit with the supplier.</p>
          ) : (
            <LedgerTable
              caption="Open bills"
              rows={openBills}
              rowKey={(b) => b.id}
              columns={[
                {
                  key: 'bill',
                  header: 'Bill',
                  cell: (b) => (
                    <div>
                      <div className="font-medium">{b.number}</div>
                      <div className="text-xs text-ink-subtle">Invoice {b.supplierInvoiceNo}</div>
                    </div>
                  ),
                },
                { key: 'due', header: 'Due', cell: (b) => <span className={b.daysOverdue ? 'text-danger' : undefined}>{formatDate(b.dueDate)}</span> },
                { key: 'owing', header: 'Owing', align: 'right', cell: (b) => inCurrency(b.balance, b.currency) },
                {
                  key: 'pay',
                  header: 'Pay',
                  align: 'right',
                  cell: (b) => (
                    <Input
                      aria-label={`Amount for ${b.number}`}
                      inputMode="decimal"
                      className="ml-auto w-32 text-right"
                      value={alloc[b.id] ?? ''}
                      onChange={(e) => setAlloc((a) => ({ ...a, [b.id]: e.target.value }))}
                    />
                  ),
                },
              ]}
            />
          )}
          <div className="mt-3 flex flex-wrap justify-end gap-6 text-sm tabular">
            <span>
              Set against bills: <strong>{inCurrency(allocated.toFixed(2), currency)}</strong>
            </span>
            <span className={left.lt(0) ? 'text-danger' : undefined}>
              {left.lt(0) ? 'More than the payment: ' : 'Left as credit: '}
              <strong>{inCurrency(left.abs().toFixed(2), currency)}</strong>
            </span>
          </div>
        </div>
        <Field label="Notes" className="mt-4">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button onClick={() => void submit()} disabled={!supplierId || !accountId || !Number(amount) || left.lt(0)}>
          Record payment
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}
