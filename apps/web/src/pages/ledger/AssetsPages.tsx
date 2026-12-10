import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Archive, BookOpenCheck, CalendarClock, EyeOff, Pencil, Plus, Trash2, Undo2 } from 'lucide-react';
import type { z } from 'zod';
import {
  ASSET_METHOD_LABELS,
  ASSET_METHODS,
  assetCategoryInputSchema,
  fixedAssetInputSchema,
  type AssetCategoryDto,
  type AssetCategoryInput,
  type AssetRegisterDto,
  type AssetScheduleDto,
  type DepreciationPreviewDto,
  type DepreciationRunDto,
  type FixedAssetDto,
  type FixedAssetInput,
  type UnregisteredLineDto,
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
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, buildQuery, errorMessage } from '@/lib/api';
import { downloadReportExcel } from '@/lib/exportExcel';
import { formatDate, formatDateTime, todayIso } from '@/lib/format';
import { useBranchOptions } from '@/lib/queries';
import { qk } from '@/lib/queryKeys';
import { zodForm } from '@/lib/zodForm';
import { Checks } from './AgeingPages';
import { ExportActions } from './ExportActions';
import { FilterField, Loading, useReportParams } from './LedgerReportPages';
import { LedgerTable } from './LedgerTable';
import { accountLabel, ghs, useBankAccountOptions, useLedgerAccountOptions, useLedgerParties } from './ledgerData';

const refresh = (queryClient: ReturnType<typeof useQueryClient>) => void queryClient.invalidateQueries({ queryKey: qk.ledger });
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const years = (months: number) => (months % 12 === 0 ? `${months / 12} ${months === 12 ? 'year' : 'years'}` : `${months} months`);

// ── Fixed assets ──────────────────────────────────────────────────────────────

export function FixedAssetsPage() {
  const [p, set] = useReportParams(['tab', 'status'] as const);
  const tab = p.tab || 'register';
  const [viewId, setViewId, closeView] = useOpenParam();
  const [form, setForm] = useState<{ open: boolean; asset: FixedAssetDto | null; from: UnregisteredLineDto | null }>({ open: false, asset: null, from: null });
  const unregistered = useQuery({
    queryKey: [...qk.ledger, 'assets-unregistered'],
    queryFn: ({ signal }) => api.get<UnregisteredLineDto[]>('/ledger/assets-unregistered', undefined, signal),
  });

  return (
    <>
      <PageHeader
        title="Fixed Assets"
        description="Equipment, computers, furniture, vehicles and software the company owns: what each cost, how much has been charged as depreciation, and what it is worth in the books."
        actions={
          <Button onClick={() => setForm({ open: true, asset: null, from: null })}>
            <Plus aria-hidden /> Add an asset
          </Button>
        }
      />
      <Tabs value={tab} onValueChange={(v) => set('tab', v === 'register' ? '' : v)}>
        <TabsList className="mb-4">
          <TabsTrigger value="register">Assets</TabsTrigger>
          <TabsTrigger value="unregistered">
            Not yet registered{unregistered.data?.length ? ` (${unregistered.data.length})` : ''}
          </TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
          <TabsTrigger value="reports">Register & schedule</TabsTrigger>
        </TabsList>
        <TabsContent value="register">
          <AssetList status={p.status} setStatus={(v) => set('status', v)} onOpen={setViewId} />
        </TabsContent>
        <TabsContent value="unregistered">
          <UnregisteredList query={unregistered} onRegister={(line) => setForm({ open: true, asset: null, from: line })} />
        </TabsContent>
        <TabsContent value="categories">
          <Categories />
        </TabsContent>
        <TabsContent value="reports">
          <AssetReports />
        </TabsContent>
      </Tabs>
      <AssetView id={viewId} onClose={closeView} onEdit={(asset) => setForm({ open: true, asset, from: null })} />
      <AssetFormDialog
        open={form.open}
        asset={form.asset}
        from={form.from}
        onOpenChange={(open) => setForm((f) => ({ ...f, open }))}
        onSaved={(a) => setViewId(a.id)}
      />
    </>
  );
}

function AssetList({ status, setStatus, onOpen }: { status: string; setStatus: (v: string) => void; onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const query = useQuery({
    queryKey: [...qk.ledger, 'assets', status || 'active', q],
    queryFn: ({ signal }) => api.get<FixedAssetDto[]>('/ledger/assets', { status: status || 'active', q: q.trim() || undefined }, signal),
  });
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <FilterField id="asset-q" label="Search">
          <Input id="asset-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, number or tag" />
        </FilterField>
        <FilterField id="asset-status" label="Show">
          <NativeSelect id="asset-status" value={status || 'active'} onChange={(e) => setStatus(e.target.value === 'active' ? '' : e.target.value)}>
            <option value="active">In use</option>
            <option value="disposed">Sold or scrapped</option>
          </NativeSelect>
        </FilterField>
      </div>
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Loading />
      ) : query.data.length === 0 ? (
        <EmptyState title="No assets here" description="Add each asset the company owns, or register them from “Not yet registered”." />
      ) : (
        <LedgerTable
          caption="Fixed assets"
          rows={query.data}
          rowKey={(a) => a.id}
          columns={[
            {
              key: 'name',
              header: 'Asset',
              cell: (a) => (
                <button type="button" className="text-left" onClick={() => onOpen(a.id)}>
                  <span className="font-medium text-accent hover:underline">{a.name}</span>
                  <span className="block text-xs text-ink-subtle">
                    {a.number}
                    {a.tag ? ` · tag ${a.tag}` : ''}
                  </span>
                </button>
              ),
            },
            { key: 'cat', header: 'Category', cell: (a) => a.categoryName },
            { key: 'date', header: 'Bought', cell: (a) => formatDate(a.purchaseDate) },
            { key: 'cost', header: 'Cost', align: 'right', cell: (a) => ghs(a.cost) },
            { key: 'acc', header: 'Depreciation', align: 'right', cell: (a) => ghs(a.accumulated) },
            { key: 'nbv', header: 'Book value', align: 'right', cell: (a) => <strong>{ghs(a.bookValue)}</strong> },
            {
              key: 'to',
              header: 'Charged to',
              cell: (a) => (a.status === 'disposed' ? <Badge tone="neutral">Disposed {formatDate(a.disposedOn)}</Badge> : a.depreciatedTo ? monthLabel(a.depreciatedTo) : '—'),
            },
          ]}
        />
      )}
    </Card>
  );
}

function UnregisteredList({ query, onRegister }: { query: ReturnType<typeof useQuery<UnregisteredLineDto[]>>; onRegister: (line: UnregisteredLineDto) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [ignoring, setIgnoring] = useState<UnregisteredLineDto | null>(null);
  return (
    <Card className="overflow-hidden">
      <p className="border-b border-border p-4 text-sm text-ink-muted">
        Postings to an asset account (from bills, journals or the bank) that no asset in the register covers yet. Register each one so it is depreciated, or set it
        aside with a reason if it is not an asset of its own (for example an upgrade to an existing one).
      </p>
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Loading />
      ) : query.data.length === 0 ? (
        <EmptyState title="Everything is registered" description="Every posting to an asset account is covered by the register." />
      ) : (
        <LedgerTable
          caption="Asset postings not yet registered"
          rows={query.data}
          rowKey={(l) => l.journalLineId}
          columns={[
            { key: 'date', header: 'Date', cell: (l) => formatDate(l.date) },
            {
              key: 'entry',
              header: 'Entry',
              cell: (l) => (
                <div>
                  <Link to={`/accounting/journals?open=${l.entryId}`} className="text-accent hover:underline">
                    {l.number}
                  </Link>
                  <div className="text-xs text-ink-subtle">{l.memo}</div>
                </div>
              ),
            },
            { key: 'account', header: 'Account', cell: (l) => l.accountLabel },
            { key: 'amount', header: 'Amount', align: 'right', cell: (l) => ghs(l.amount) },
            { key: 'left', header: 'Not registered', align: 'right', cell: (l) => ghs((Number(l.amount) - Number(l.registered)).toFixed(2)) },
            {
              key: 'act',
              header: '',
              align: 'right',
              cell: (l) => (
                <div className="flex justify-end gap-1">
                  <Button size="sm" onClick={() => onRegister(l)}>
                    Register
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setIgnoring(l)} aria-label={`Set aside ${l.number}`}>
                    <EyeOff aria-hidden />
                  </Button>
                </div>
              ),
            },
          ]}
        />
      )}
      <ReasonDialog
        open={Boolean(ignoring)}
        onOpenChange={(o) => !o && setIgnoring(null)}
        title="Set this posting aside?"
        description="It stops showing here. Nothing changes in the books."
        label="Why isn’t it an asset of its own?"
        confirmLabel="Set aside"
        onConfirm={async (reason) => {
          if (!ignoring) return;
          try {
            await run(() => api.post('/ledger/assets-unregistered/ignore', { journalLineId: ignoring.journalLineId, reason }), { success: 'Set aside' });
            refresh(queryClient);
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
    </Card>
  );
}

function useCategories() {
  return useQuery({
    queryKey: [...qk.ledger, 'asset-categories'],
    queryFn: ({ signal }) => api.get<AssetCategoryDto[]>('/ledger/assets/categories', undefined, signal),
    staleTime: 60_000,
  });
}

function AssetView({ id, onClose, onEdit }: { id: string | null; onClose: () => void; onEdit: (a: FixedAssetDto) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [confirm, setConfirm] = useState<'delete' | 'dispose' | null>(null);
  const query = useQuery({
    queryKey: [...qk.ledger, 'asset', id],
    queryFn: ({ signal }) => api.get<FixedAssetDto>(`/ledger/assets/${id}`, undefined, signal),
    enabled: Boolean(id),
  });
  const a = query.data;
  const charged = a ? a.charges.length > 0 : false;

  return (
    <>
      <RecordModal
        open={Boolean(id)}
        onOpenChange={(o) => !o && onClose()}
        title={a?.name ?? 'Asset'}
        reference={a?.number}
        status={a && (a.status === 'disposed' ? <Badge tone="neutral">Disposed</Badge> : <Badge tone="success" dot>In use</Badge>)}
        subtitle={a && `${a.categoryName} · bought ${formatDate(a.purchaseDate)}`}
        loading={query.isPending && Boolean(id)}
        error={query.isError ? errorMessage(query.error) : null}
        onRetry={() => void query.refetch()}
        actions={
          a &&
          a.status === 'active' && (
            <>
              <Button variant="secondary" onClick={() => { onClose(); onEdit(a); }}>
                <Pencil aria-hidden /> Edit
              </Button>
              {!charged && (
                <Button variant="secondary" onClick={() => setConfirm('delete')}>
                  <Trash2 aria-hidden /> Delete
                </Button>
              )}
              <Button variant="secondary" onClick={() => setConfirm('dispose')}>
                <Archive aria-hidden /> Sell or scrap
              </Button>
            </>
          )
        }
        tabs={
          a
            ? [
                {
                  value: 'value',
                  label: 'Value',
                  content: (
                    <DetailList
                      items={[
                        { label: 'Cost', value: ghs(a.cost) },
                        { label: 'Residual value', value: ghs(a.residualValue) },
                        { label: 'Method', value: `${ASSET_METHOD_LABELS[a.method]}${a.ratePercent ? ` at ${Number(a.ratePercent)}% a year` : ''}` },
                        { label: 'Useful life', value: years(a.lifeMonths) },
                        { label: 'Depreciation before the books', value: Number(a.openingAccumulated) ? ghs(a.openingAccumulated) : null },
                        { label: 'Depreciation to date', value: ghs(a.accumulated) },
                        { label: 'Book value', value: ghs(a.bookValue) },
                        { label: 'Next monthly charge', value: a.status === 'active' ? ghs(a.monthlyCharge) : null },
                        { label: 'Charged to', value: a.depreciatedTo ? monthLabel(a.depreciatedTo) : 'Not yet charged' },
                      ]}
                    />
                  ),
                },
                {
                  value: 'charges',
                  label: `Charges (${a.charges.length})`,
                  content: a.charges.length ? (
                    <LedgerTable
                      caption="Depreciation charged"
                      rows={[...a.charges].reverse()}
                      rowKey={(c) => c.month}
                      columns={[
                        { key: 'month', header: 'Month', cell: (c) => monthLabel(c.month) },
                        { key: 'how', header: '', cell: (c) => (c.runId ? 'Monthly run' : 'On disposal') },
                        { key: 'amount', header: 'Amount', align: 'right', cell: (c) => ghs(c.amount) },
                      ]}
                    />
                  ) : (
                    <p className="text-sm text-ink-muted">No depreciation charged yet. It is charged from the Depreciation page.</p>
                  ),
                },
                {
                  value: 'details',
                  label: 'Details',
                  content: (
                    <DetailList
                      items={[
                        { label: 'Tag', value: a.tag },
                        { label: 'Account', value: a.accountLabel },
                        { label: 'Branch', value: a.branchName ?? 'Whole company' },
                        { label: 'Supplier', value: a.supplierName },
                        { label: 'Notes', value: a.notes },
                        { label: 'Disposed', value: a.disposedOn ? `${formatDate(a.disposedOn)}: ${a.disposalNote ?? ''}` : null },
                        { label: 'Proceeds', value: a.proceeds !== null && a.disposedOn ? ghs(a.proceeds) : null },
                        {
                          label: 'Disposal entry',
                          value: a.disposalEntryId ? (
                            <Link to={`/accounting/journals?open=${a.disposalEntryId}`} className="text-accent hover:underline">
                              Open the journal
                            </Link>
                          ) : null,
                        },
                        { label: 'Added', value: formatDateTime(a.createdAt) },
                      ]}
                    />
                  ),
                },
              ]
            : []
        }
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this asset from the register?"
        description="Nothing has been charged on it, so the books don’t change. Its cost stays on the asset account and shows again under “Not yet registered”."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!a) return;
          try {
            await run(() => api.delete(`/ledger/assets/${a.id}`), { success: 'Asset deleted' });
            refresh(queryClient);
            onClose();
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
      {a && <DisposeDialog open={confirm === 'dispose'} asset={a} onClose={() => setConfirm(null)} onDone={() => refresh(queryClient)} />}
    </>
  );
}

type AssetFormOutput = z.output<typeof fixedAssetInputSchema>;

function AssetFormDialog({
  open,
  asset,
  from,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  asset: FixedAssetDto | null;
  from: UnregisteredLineDto | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (a: FixedAssetDto) => void;
}) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const categories = useCategories();
  const branches = useBranchOptions();
  const parties = useLedgerParties();
  const initial = (): FixedAssetInput =>
    asset
      ? {
          name: asset.name,
          tag: asset.tag ?? '',
          categoryId: asset.categoryId,
          branchId: asset.branchId,
          supplierId: asset.supplierId,
          purchaseDate: asset.purchaseDate,
          cost: asset.cost,
          residualValue: asset.residualValue,
          lifeMonths: asset.lifeMonths,
          method: asset.method,
          ratePercent: asset.ratePercent,
          openingAccumulated: asset.openingAccumulated,
          sourceLineId: asset.sourceLineId,
          notes: asset.notes ?? '',
        }
      : {
          name: from?.memo.slice(0, 200) ?? '',
          tag: '',
          categoryId: categories.data?.find((c) => c.accountId === from?.accountId && c.isActive)?.id ?? '',
          branchId: null,
          supplierId: from?.supplierId ?? null,
          purchaseDate: from?.date ?? todayIso(),
          cost: from ? (Number(from.amount) - Number(from.registered)).toFixed(2) : '',
          residualValue: '0',
          lifeMonths: 60,
          method: 'straight_line',
          ratePercent: null,
          openingAccumulated: '0',
          sourceLineId: from?.journalLineId ?? null,
          notes: '',
        };
  const form = useForm<FixedAssetInput, unknown, AssetFormOutput>({ resolver: zodForm(fixedAssetInputSchema), defaultValues: initial() });
  const { errors, isDirty } = form.formState;
  useEffect(() => {
    if (!open) return;
    const values = initial();
    const cat = categories.data?.find((c) => c.id === values.categoryId);
    if (!asset && cat) {
      values.lifeMonths = cat.lifeMonths;
      values.method = cat.method;
      values.ratePercent = cat.ratePercent;
    }
    form.reset(values);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  }, [open, asset, from, categories.data]);
  const method = form.watch('method');
  // Figures that make up the books can't change once depreciation has been charged.
  const locked = Boolean(asset && asset.charges.length);

  const onCategory = (id: string) => {
    const cat = categories.data?.find((c) => c.id === id);
    if (!cat || locked) return;
    form.setValue('lifeMonths', cat.lifeMonths, { shouldDirty: true });
    form.setValue('method', cat.method, { shouldDirty: true });
    form.setValue('ratePercent', cat.ratePercent, { shouldDirty: true });
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const saved = await run(
        () => (asset ? api.put<FixedAssetDto>(`/ledger/assets/${asset.id}`, values) : api.post<FixedAssetDto>('/ledger/assets', values)),
        { success: asset ? 'Asset saved' : 'Asset added to the register' },
      );
      refresh(queryClient);
      onOpenChange(false);
      if (saved) onSaved(saved);
    } catch {
      // The error dialog already explained the failure.
    }
  });

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={isDirty} size="lg" title={asset ? `Edit ${asset.number}` : 'Add an asset'}>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          {from && (
            <p className="mb-4 rounded-2xl bg-info/10 p-3 text-sm">
              From {from.number} on {formatDate(from.date)}: {from.memo}. Adding it to the register doesn’t post anything; the cost is already in {from.accountLabel}.
            </p>
          )}
          {locked && <p className="mb-4 rounded-2xl bg-warning/10 p-3 text-sm">Depreciation has been charged on this asset, so its cost, dates and life can no longer change.</p>}
          <FormGrid>
            <Field label="Name" error={errors.name?.message} required className="sm:col-span-2">
              <Input {...form.register('name')} />
            </Field>
            <Field label="Category" error={errors.categoryId?.message} required>
              <NativeSelect {...form.register('categoryId', { onChange: (e) => onCategory(e.target.value) })} disabled={locked}>
                <option value="">Choose</option>
                {(categories.data ?? [])
                  .filter((c) => c.isActive || c.id === asset?.categoryId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="Tag or serial number" error={errors.tag?.message}>
              <Input {...form.register('tag')} />
            </Field>
            <Field label="Bought on" error={errors.purchaseDate?.message} required hint="Depreciation starts the month after.">
              <Input type="date" {...form.register('purchaseDate')} disabled={locked} />
            </Field>
            <Field label="Cost (GHS)" error={errors.cost?.message} required>
              <Input inputMode="decimal" {...form.register('cost')} disabled={locked} />
            </Field>
            <Field label="Residual value (GHS)" hint="What it should still be worth at the end of its life." error={errors.residualValue?.message}>
              <Input inputMode="decimal" {...form.register('residualValue')} disabled={locked} />
            </Field>
            <Field label="Useful life (months)" error={errors.lifeMonths?.message} required>
              <Input inputMode="numeric" {...form.register('lifeMonths')} disabled={locked} />
            </Field>
            <Field label="Method" error={errors.method?.message}>
              <NativeSelect {...form.register('method')} disabled={locked}>
                {ASSET_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {ASSET_METHOD_LABELS[m]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {method === 'reducing_balance' && (
              <Field label="Rate a year (%)" error={errors.ratePercent?.message} required>
                <Input inputMode="decimal" {...form.register('ratePercent')} disabled={locked} />
              </Field>
            )}
            <Field
              label="Depreciation before the books started (GHS)"
              hint="Only for assets bought before the books start date: what was already charged in the old books."
              error={errors.openingAccumulated?.message}
            >
              <Input inputMode="decimal" {...form.register('openingAccumulated')} disabled={locked} />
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
            <Field label="Supplier">
              <NativeSelect value={form.watch('supplierId') ?? ''} onChange={(e) => form.setValue('supplierId', e.target.value || null, { shouldDirty: true })}>
                <option value="">None</option>
                {(parties.data?.suppliers ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <Input {...form.register('notes')} />
            </Field>
          </FormGrid>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">{asset ? 'Save' : 'Add to the register'}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function DisposeDialog({ open, asset, onClose, onDone }: { open: boolean; asset: FixedAssetDto; onClose: () => void; onDone: () => void }) {
  const { run } = useOperation();
  const banks = useBankAccountOptions();
  const [date, setDate] = useState(todayIso());
  const [proceeds, setProceeds] = useState('0');
  const [accountId, setAccountId] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!open) return;
    setDate(todayIso());
    setProceeds('0');
    setAccountId('');
    setNote('');
  }, [open]);
  const submit = async () => {
    try {
      await run(() => api.post(`/ledger/assets/${asset.id}/dispose`, { date, proceeds, proceedsAccountId: accountId || null, note }), { success: 'Asset disposed' });
      onDone();
      onClose();
    } catch {
      // The error dialog already explained the failure.
    }
  };
  return (
    <FormDialog open={open} onOpenChange={(o) => !o && onClose()} isDirty={Boolean(note)} size="md" title={`Sell or scrap ${asset.name}`}>
      <DialogBody>
        <p className="mb-4 text-sm text-ink-muted">
          Depreciation is charged up to the month it goes, then its cost and depreciation leave the books. Any difference between the money received and its book
          value is posted as a gain or loss on disposal.
        </p>
        <FormGrid>
          <Field label="Date it went" required>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Money received (GHS)" hint="0 if scrapped or written off.">
            <Input inputMode="decimal" value={proceeds} onChange={(e) => setProceeds(e.target.value)} />
          </Field>
          {Number(proceeds) > 0 && (
            <Field label="Received into" required className="sm:col-span-2">
              <NativeSelect value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Choose a bank or cash account</option>
                {(banks.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {accountLabel(b)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="What happened to it" required className="sm:col-span-2">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Sold to …, stolen, broken beyond repair" />
          </Field>
        </FormGrid>
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button variant="destructive" onClick={() => void submit()} disabled={!note.trim() || (Number(proceeds) > 0 && !accountId)}>
          Dispose
        </Button>
      </DialogFooter>
    </FormDialog>
  );
}

function Categories() {
  const query = useCategories();
  const [editing, setEditing] = useState<{ open: boolean; cat: AssetCategoryDto | null }>({ open: false, cat: null });
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-border p-4">
        <p className="text-sm text-ink-muted">Each category sets the asset account, the expense account its depreciation goes to, and the life new assets start with.</p>
        <Button variant="secondary" onClick={() => setEditing({ open: true, cat: null })}>
          <Plus aria-hidden /> New category
        </Button>
      </div>
      {query.isError ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Loading />
      ) : (
        <LedgerTable
          caption="Asset categories"
          rows={query.data}
          rowKey={(c) => c.id}
          rowClassName={(c) => (c.isActive ? undefined : 'opacity-60')}
          columns={[
            {
              key: 'name',
              header: 'Category',
              cell: (c) => (
                <button type="button" className="font-medium text-accent hover:underline" onClick={() => setEditing({ open: true, cat: c })}>
                  {c.name}
                </button>
              ),
            },
            { key: 'acc', header: 'Asset account', cell: (c) => c.accountLabel },
            { key: 'exp', header: 'Depreciation to', cell: (c) => c.expenseAccountLabel },
            { key: 'life', header: 'Life', cell: (c) => `${years(c.lifeMonths)}, ${ASSET_METHOD_LABELS[c.method].toLowerCase()}${c.ratePercent ? ` ${Number(c.ratePercent)}%` : ''}` },
            { key: 'n', header: 'Assets', align: 'right', cell: (c) => c.assetCount },
          ]}
        />
      )}
      <CategoryDialog open={editing.open} cat={editing.cat} onOpenChange={(open) => setEditing((e) => ({ ...e, open }))} />
    </Card>
  );
}

function CategoryDialog({ open, cat, onOpenChange }: { open: boolean; cat: AssetCategoryDto | null; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const accounts = useLedgerAccountOptions();
  const initial = (): AssetCategoryInput =>
    cat
      ? { name: cat.name, accountId: cat.accountId, expenseAccountId: cat.expenseAccountId, lifeMonths: cat.lifeMonths, method: cat.method, ratePercent: cat.ratePercent }
      : { name: '', accountId: '', expenseAccountId: '', lifeMonths: 60, method: 'straight_line', ratePercent: null };
  const form = useForm<AssetCategoryInput, unknown, z.output<typeof assetCategoryInputSchema>>({ resolver: zodForm(assetCategoryInputSchema), defaultValues: initial() });
  const { errors, isDirty } = form.formState;
  useEffect(() => {
    if (open) form.reset(initial());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  }, [open, cat]);
  const method = form.watch('method');
  const all = accounts.data ?? [];
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await run(() => (cat ? api.put(`/ledger/assets/categories/${cat.id}`, values) : api.post('/ledger/assets/categories', values)), { success: 'Category saved' });
      refresh(queryClient);
      onOpenChange(false);
    } catch {
      // The error dialog already explained the failure.
    }
  });
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={isDirty} size="md" title={cat ? `Edit ${cat.name}` : 'New asset category'}>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          <FormGrid>
            <Field label="Name" error={errors.name?.message} required className="sm:col-span-2">
              <Input {...form.register('name')} />
            </Field>
            <Field label="Asset account" error={errors.accountId?.message} required className="sm:col-span-2">
              <NativeSelect {...form.register('accountId')}>
                <option value="">Choose</option>
                {all
                  .filter((a) => a.group === 'non_current_asset' && a.systemKey !== 'accumulated_depreciation')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a)}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="Depreciation expense account" error={errors.expenseAccountId?.message} required className="sm:col-span-2">
              <NativeSelect {...form.register('expenseAccountId')}>
                <option value="">Choose</option>
                {all
                  .filter((a) => a.group === 'expense')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a)}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="Life (months)" error={errors.lifeMonths?.message} required>
              <Input inputMode="numeric" {...form.register('lifeMonths')} />
            </Field>
            <Field label="Method">
              <NativeSelect {...form.register('method')}>
                {ASSET_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {ASSET_METHOD_LABELS[m]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {method === 'reducing_balance' && (
              <Field label="Rate a year (%)" error={errors.ratePercent?.message} required>
                <Input inputMode="decimal" {...form.register('ratePercent')} />
              </Field>
            )}
          </FormGrid>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">Save</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function AssetReports() {
  const [p, set] = useReportParams(['asAt', 'from', 'to'] as const);
  const asAt = p.asAt || todayIso();
  const to = p.to || todayIso();
  const from = p.from || `${to.slice(0, 4)}-01-01`;
  const register = useQuery({
    queryKey: [...qk.ledger, 'assets-register', asAt],
    queryFn: ({ signal }) => api.get<AssetRegisterDto>('/ledger/assets-register', { asAt }, signal),
  });
  const schedule = useQuery({
    queryKey: [...qk.ledger, 'assets-schedule', from, to],
    queryFn: ({ signal }) => api.get<AssetScheduleDto>('/ledger/assets-schedule', { dateFrom: from, dateTo: to }, signal),
  });
  const r = register.data;
  const s = schedule.data;

  const registerExcel = () => {
    if (!r) return;
    const rows: (string | number | null)[][] = [['Fixed asset register'], [`As at ${formatDate(asAt)}`], [], ['Number', 'Asset', 'Tag', 'Bought', 'Cost', 'Depreciation', 'Book value']];
    for (const c of r.categories) {
      rows.push([c.categoryName]);
      for (const a of c.assets) rows.push([a.number, a.name, a.tag, a.purchaseDate, Number(a.cost), Number(a.accumulated), Number(a.bookValue)]);
      rows.push(['', `Total ${c.categoryName}`, '', '', Number(c.cost), Number(c.accumulated), Number(c.bookValue)]);
    }
    rows.push(['', 'Total', '', '', Number(r.totals.cost), Number(r.totals.accumulated), Number(r.totals.bookValue)]);
    void downloadReportExcel(`asset-register-${asAt}`, rows, { widths: [12, 40, 14, 12, 16, 16, 16], boldRows: (row, i) => i === 3 || String(row[1] ?? '').startsWith('Total') });
  };
  const scheduleExcel = () => {
    if (!s) return;
    const head = ['Category', 'Cost at start', 'Additions', 'Disposals', 'Cost at end', 'Depreciation at start', 'Charge', 'On disposals', 'Depreciation at end', 'Book value at start', 'Book value at end'];
    const line = (x: AssetScheduleDto['totals'], name: string) => [name, ...(['costOpening', 'additions', 'disposals', 'costClosing', 'depOpening', 'charge', 'depDisposals', 'depClosing', 'nbvOpening', 'nbvClosing'] as const).map((k) => Number(x[k]))];
    void downloadReportExcel(`asset-schedule-${from}-${to}`, [['Fixed asset schedule'], [`${formatDate(from)} to ${formatDate(to)}`], [], head, ...s.rows.map((x) => line(x, x.categoryName)), line(s.totals, 'Total')], {
      widths: [28, 14, 14, 14, 14, 16, 14, 14, 16, 16, 16],
      boldRows: (row, i) => i === 3 || row[0] === 'Total',
    });
  };

  return (
    <div className="space-y-6">
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Register</h2>
            <p className="text-sm text-ink-muted">Every asset held on a date, by category.</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <FilterField id="reg-at" label="As at">
              <Input id="reg-at" type="date" value={asAt} onChange={(e) => set('asAt', e.target.value)} />
            </FilterField>
            {r && <ExportActions pdfPath={`/ledger/assets-register/pdf${buildQuery({ asAt })}`} filename={`Asset-register-${asAt}`} onExcel={registerExcel} />}
          </div>
        </div>
        <Card className="overflow-hidden">
          {register.isError ? (
            <ErrorState message={errorMessage(register.error)} onRetry={() => void register.refetch()} />
          ) : !r ? (
            <Loading />
          ) : r.categories.length === 0 ? (
            <EmptyState title="No assets held" description={`Nothing in the register on ${formatDate(asAt)}.`} />
          ) : (
            <LedgerTable
              caption="Fixed asset register"
              rows={r.categories.flatMap((c) => [
                { key: `h-${c.categoryId}`, kind: 'head' as const, name: `${c.categoryName} (${c.accountLabel})`, cost: '', acc: '', nbv: '', date: '' },
                ...c.assets.map((a) => ({ key: a.id, kind: 'row' as const, name: `${a.number} ${a.name}${a.tag ? ` (${a.tag})` : ''}`, cost: a.cost, acc: a.accumulated, nbv: a.bookValue, date: a.purchaseDate })),
                { key: `t-${c.categoryId}`, kind: 'total' as const, name: `Total ${c.categoryName}`, cost: c.cost, acc: c.accumulated, nbv: c.bookValue, date: '' },
              ])}
              rowKey={(x) => x.key}
              rowClassName={(x) => (x.kind === 'row' ? undefined : 'font-semibold')}
              columns={[
                { key: 'name', header: 'Asset', cell: (x) => <span className={x.kind === 'row' ? 'pl-3' : undefined}>{x.name}</span> },
                { key: 'date', header: 'Bought', cell: (x) => (x.date ? formatDate(x.date) : '') },
                { key: 'cost', header: 'Cost', align: 'right', cell: (x) => (x.cost ? ghs(x.cost) : '') },
                { key: 'acc', header: 'Depreciation', align: 'right', cell: (x) => (x.acc ? ghs(x.acc) : '') },
                { key: 'nbv', header: 'Book value', align: 'right', cell: (x) => (x.nbv ? ghs(x.nbv) : '') },
              ]}
              footer={[['Total', '', ghs(r.totals.cost), ghs(r.totals.accumulated), ghs(r.totals.bookValue)]]}
            />
          )}
        </Card>
        {r && (
          <div className="mt-3">
            <Checks checks={r.checks} />
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Schedule</h2>
            <p className="text-sm text-ink-muted">How cost and depreciation moved over a period, the table auditors ask for.</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <FilterField id="sch-from" label="From">
              <Input id="sch-from" type="date" value={from} onChange={(e) => set('from', e.target.value)} />
            </FilterField>
            <FilterField id="sch-to" label="To">
              <Input id="sch-to" type="date" value={to} onChange={(e) => set('to', e.target.value)} />
            </FilterField>
            {s && <ExportActions pdfPath={`/ledger/assets-schedule/pdf${buildQuery({ dateFrom: from, dateTo: to })}`} filename={`Asset-schedule-${from}-${to}`} onExcel={scheduleExcel} />}
          </div>
        </div>
        <Card className="overflow-hidden">
          {schedule.isError ? (
            <ErrorState message={errorMessage(schedule.error)} onRetry={() => void schedule.refetch()} />
          ) : !s ? (
            <Loading />
          ) : (
            <LedgerTable
              caption="Fixed asset schedule"
              rows={[...s.rows, { ...s.totals, categoryName: 'Total' }]}
              rowKey={(x) => x.categoryName}
              rowClassName={(x) => (x.categoryName === 'Total' ? 'font-semibold' : undefined)}
              columns={[
                { key: 'cat', header: 'Category', cell: (x) => x.categoryName },
                { key: 'co', header: 'Cost at start', align: 'right', cell: (x) => ghs(x.costOpening) },
                { key: 'add', header: 'Additions', align: 'right', cell: (x) => ghs(x.additions) },
                { key: 'dis', header: 'Disposals', align: 'right', cell: (x) => ghs(x.disposals, { brackets: true }) },
                { key: 'cc', header: 'Cost at end', align: 'right', cell: (x) => ghs(x.costClosing) },
                { key: 'do', header: 'Dep. at start', align: 'right', cell: (x) => ghs(x.depOpening) },
                { key: 'ch', header: 'Charge', align: 'right', cell: (x) => ghs(x.charge) },
                { key: 'dd', header: 'On disposals', align: 'right', cell: (x) => ghs(x.depDisposals, { brackets: true }) },
                { key: 'dc', header: 'Dep. at end', align: 'right', cell: (x) => ghs(x.depClosing) },
                { key: 'nbv', header: 'Book value at end', align: 'right', cell: (x) => ghs(x.nbvClosing) },
              ]}
            />
          )}
        </Card>
      </section>
    </div>
  );
}

// ── Depreciation ──────────────────────────────────────────────────────────────

export function DepreciationPage() {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [month, setMonth] = useState('');
  const [undo, setUndo] = useState<DepreciationRunDto | null>(null);
  const preview = useQuery({
    queryKey: [...qk.ledger, 'depreciation', 'preview', month],
    queryFn: ({ signal }) => api.get<DepreciationPreviewDto>('/ledger/depreciation/preview', { month: month || undefined }, signal),
  });
  const runs = useQuery({
    queryKey: [...qk.ledger, 'depreciation', 'runs'],
    queryFn: ({ signal }) => api.get<DepreciationRunDto[]>('/ledger/depreciation/runs', undefined, signal),
  });
  const p = preview.data;
  const next = p?.nextMonth;
  const isNext = p && p.month === p.nextMonth;

  return (
    <>
      <PageHeader
        title="Month-end run"
        description="Each month, charge depreciation on the assets in the register and the month’s share of prepaid expenses such as rent and insurance. Months go in order, one journal each, and the same month can never be charged twice."
      />
      <Card className="mb-6 p-5">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <FilterField id="dep-month" label="Month">
            <Input id="dep-month" type="month" value={month || next || ''} onChange={(e) => setMonth(e.target.value)} />
          </FilterField>
          {next && (
            <p className="pb-2 text-sm text-ink-muted">
              <CalendarClock className="mr-1 inline size-4" aria-hidden />
              Next month to charge: <strong>{monthLabel(next)}</strong>
            </p>
          )}
        </div>
        {preview.isError ? (
          <ErrorState message={errorMessage(preview.error)} onRetry={() => void preview.refetch()} />
        ) : !p ? (
          <Loading />
        ) : p.alreadyRun ? (
          <p className="text-sm">{monthLabel(p.month)} has already been charged.</p>
        ) : (
          <div className="space-y-4">
            {p.lines.length === 0 && p.prepayments.length === 0 && (
              <EmptyState
                title={`Nothing to charge for ${monthLabel(p.month)}`}
                description="No asset depreciates and no prepaid expense falls in that month. Post it anyway to move on to the next month."
              />
            )}
            {p.lines.length > 0 && (
              <>
                <LedgerTable
                  caption={`Depreciation for ${monthLabel(p.month)} by account`}
                  rows={p.byCategory}
                  rowKey={(c) => c.categoryName}
                  columns={[
                    { key: 'cat', header: 'Depreciation', cell: (c) => c.categoryName },
                    { key: 'exp', header: 'Charged to', cell: (c) => c.expenseAccountLabel },
                    { key: 'amount', header: 'Amount', align: 'right', cell: (c) => ghs(c.amount) },
                  ]}
                  footer={[['Total depreciation', '', ghs(p.total)]]}
                />
                <details className="text-sm">
                  <summary className="cursor-pointer text-accent">Each asset ({p.lines.length})</summary>
                  <LedgerTable
                    caption="Depreciation by asset"
                    rows={p.lines}
                    rowKey={(l) => l.assetId}
                    columns={[
                      { key: 'n', header: 'Asset', cell: (l) => `${l.number} ${l.name}` },
                      { key: 'c', header: 'Category', cell: (l) => l.categoryName },
                      { key: 'a', header: 'Amount', align: 'right', cell: (l) => ghs(l.amount) },
                    ]}
                  />
                </details>
              </>
            )}
            {p.prepayments.length > 0 && (
              <LedgerTable
                caption={`Prepaid expenses charged for ${monthLabel(p.month)}`}
                rows={p.prepayments}
                rowKey={(r) => r.expenseId}
                columns={[
                  { key: 'n', header: 'Prepaid expense', cell: (r) => `${r.number} ${r.category}` },
                  { key: 'm', header: 'Months', cell: (r) => r.months.map(monthLabel).join(', ') },
                  { key: 'a', header: 'Charged to', cell: (r) => r.accountLabel },
                  { key: 'amt', header: 'Amount', align: 'right', cell: (r) => ghs(r.amount) },
                ]}
                footer={[['Total prepaid expenses', '', '', ghs(p.prepaymentTotal)]]}
              />
            )}
            <Button
              disabled={!isNext}
              onClick={async () => {
                try {
                  await run(() => api.post('/ledger/depreciation/run', { month: p.month }), { success: `Month-end run for ${monthLabel(p.month)} posted` });
                  setMonth('');
                  refresh(queryClient);
                } catch {
                  // The error dialog already explained the failure.
                }
              }}
            >
              Post {monthLabel(p.month)}
            </Button>
            {!isNext && next && <p className="text-sm text-ink-muted">Only {monthLabel(next)} can be posted now; this is a preview.</p>}
          </div>
        )}
      </Card>

      <h2 className="mb-3 text-base font-semibold">Months charged</h2>
      <Card className="overflow-hidden">
        {runs.isError ? (
          <ErrorState message={errorMessage(runs.error)} onRetry={() => void runs.refetch()} />
        ) : !runs.data ? (
          <Loading />
        ) : runs.data.length === 0 ? (
          <EmptyState title="No month posted yet" description="Each month posted shows here." />
        ) : (
          <LedgerTable
            caption="Depreciation runs"
            rows={runs.data}
            rowKey={(r) => r.id}
            columns={[
              { key: 'month', header: 'Month', cell: (r) => monthLabel(r.month) },
              { key: 'assets', header: 'Assets', align: 'right', cell: (r) => r.assets },
              { key: 'total', header: 'Depreciation', align: 'right', cell: (r) => ghs(r.total) },
              { key: 'prepaid', header: 'Prepaid expenses', align: 'right', cell: (r) => ghs(r.prepaid) },
              {
                key: 'entry',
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
              { key: 'when', header: 'Posted', cell: (r) => formatDateTime(r.createdAt) },
              {
                key: 'undo',
                header: '',
                align: 'right',
                cell: (r) =>
                  r.canUndo && (
                    <Button variant="ghost" size="sm" onClick={() => setUndo(r)}>
                      <Undo2 aria-hidden /> Undo
                    </Button>
                  ),
              },
            ]}
          />
        )}
      </Card>
      {p && p.prepaidSchedule.length > 0 && (
        <>
          <h2 className="mb-3 mt-6 text-base font-semibold">Prepaid expenses being spread</h2>
          <Card className="overflow-hidden">
            <LedgerTable
              caption="Prepaid expenses and what is left to charge"
              rows={p.prepaidSchedule}
              rowKey={(r) => r.expenseId}
              columns={[
                { key: 'n', header: 'Record', cell: (r) => `${r.number} ${r.category}` },
                { key: 'p', header: 'Covers', cell: (r) => `${formatDate(r.periodFrom)} to ${formatDate(r.periodTo)}` },
                { key: 't', header: 'Paid', align: 'right', cell: (r) => ghs(r.total) },
                { key: 'c', header: 'Charged', align: 'right', cell: (r) => ghs(r.charged) },
                { key: 'r', header: 'Still prepaid', align: 'right', cell: (r) => ghs(r.remaining) },
              ]}
            />
          </Card>
        </>
      )}
      <ConfirmDialog
        open={Boolean(undo)}
        onOpenChange={(o) => !o && setUndo(null)}
        title={undo ? `Undo ${monthLabel(undo.month)}?` : 'Undo'}
        description="Its journal is reversed and the month can be charged again. Only the latest month can be undone."
        confirmLabel="Undo"
        destructive
        onConfirm={async () => {
          if (!undo) return;
          try {
            await run(() => api.post(`/ledger/depreciation/runs/${undo.id}/undo`), { success: 'Month-end run undone' });
            refresh(queryClient);
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
    </>
  );
}
