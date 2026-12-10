import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  EXPENSE_FIELD_TYPE_LABELS,
  EXPENSE_FIELD_TYPES,
  EXPENSE_KIND_LABELS,
  EXPENSE_KINDS,
  fieldKeyFor,
  type ExpenseCategoryDto,
  type ExpenseCategoryField,
  type ExpenseCategoryInput,
  type ExpenseFieldType,
  type ExpenseKind,
} from '@tsm/shared';
import { ConfirmDialog, FormDialog } from '@/components/app/dialogs';
import { useOperation } from '@/components/app/OperationFeedback';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { LedgerTable } from './LedgerTable';
import { useLedgerAccountOptions } from './ledgerData';

const KIND_SHORT: Record<ExpenseKind, string> = { general: 'Expenses', tender_in: 'Tender-In', tender_out: 'Tender-Out' };

function emptyInput(): ExpenseCategoryInput {
  return { name: '', kinds: ['general'], accountId: '', fields: [], monthly: false, prepaid: false, isActive: true, sortOrder: 500 };
}

function toInput(c: ExpenseCategoryDto): ExpenseCategoryInput {
  return { name: c.name, kinds: c.kinds, accountId: c.account.id, fields: c.fields, monthly: c.monthly, prepaid: c.prepaid, isActive: c.isActive, sortOrder: c.sortOrder };
}

function Tick({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  );
}

/**
 * The fixed list of expense categories the expense form offers. Each posts to one account and
 * can ask for extra details (the vehicle for fuel, the bill month for electricity).
 */
export function ExpenseCategoriesSection() {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const categories = useQuery({
    queryKey: [...qk.ledger, 'expense-categories'],
    queryFn: ({ signal }) => api.get<ExpenseCategoryDto[]>('/ledger/expense-categories', undefined, signal),
  });
  const [editing, setEditing] = useState<ExpenseCategoryDto | 'new' | null>(null);
  const [removing, setRemoving] = useState<ExpenseCategoryDto | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: qk.ledger });
    void queryClient.invalidateQueries({ queryKey: qk.expenses });
  };

  return (
    <>
      <div className="flex justify-end px-5 pt-4">
        <Button size="sm" onClick={() => setEditing('new')}>
          <Plus aria-hidden /> Add category
        </Button>
      </div>
      {categories.isError ? (
        <ErrorState message={errorMessage(categories.error)} onRetry={() => void categories.refetch()} />
      ) : !categories.data ? (
        <Skeleton className="m-5 h-32 rounded-2xl" />
      ) : categories.data.length === 0 ? (
        <EmptyState title="No categories" description="Add the kinds of spending staff record." />
      ) : (
        <LedgerTable
          caption="Expense categories"
          rows={categories.data}
          rowKey={(c) => c.id}
          columns={[
            {
              key: 'name',
              header: 'Category',
              cell: (c) => (
                <span className={c.isActive ? '' : 'text-ink-muted line-through'}>
                  {c.name}
                  {c.fields.length > 0 && <span className="block text-xs text-ink-muted">Asks for: {c.fields.map((f) => f.label).join(', ')}</span>}
                </span>
              ),
            },
            { key: 'kinds', header: 'Used for', cell: (c) => c.kinds.map((k) => KIND_SHORT[k]).join(', ') },
            { key: 'account', header: 'Posts to', cell: (c) => `${c.account.code} ${c.account.name}` },
            {
              key: 'flags',
              header: '',
              cell: (c) => (
                <span className="flex flex-wrap gap-1">
                  {c.monthly && <Badge tone="info">Monthly</Badge>}
                  {c.prepaid && <Badge tone="accent">Spread over period</Badge>}
                  {!c.isActive && <Badge>Hidden</Badge>}
                </span>
              ),
            },
            { key: 'used', header: 'Records', align: 'right', cell: (c) => c.used },
            {
              key: 'actions',
              header: '',
              align: 'right',
              cell: (c) => (
                <span className="inline-flex gap-1">
                  <Button variant="ghost" size="icon-sm" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>
                    <Pencil aria-hidden />
                  </Button>
                  {c.used === 0 && (
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete ${c.name}`} onClick={() => setRemoving(c)}>
                      <Trash2 aria-hidden />
                    </Button>
                  )}
                </span>
              ),
            },
          ]}
        />
      )}
      <CategoryDialog
        category={editing === 'new' ? null : editing}
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        onSaved={() => {
          setEditing(null);
          refresh();
        }}
      />
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing ? `Delete ${removing.name}?` : 'Delete'}
        description="No record uses it, so it is removed from the list for good."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          try {
            await run(() => api.delete(`/ledger/expense-categories/${removing.id}`), { success: 'Category deleted' });
            setRemoving(null);
            refresh();
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
    </>
  );
}

function CategoryDialog({
  category,
  open,
  onOpenChange,
  onSaved,
}: {
  category: ExpenseCategoryDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { run } = useOperation();
  const accounts = useLedgerAccountOptions();
  const [value, setValue] = useState<ExpenseCategoryInput>(emptyInput);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (open) {
      setValue(category ? toInput(category) : emptyInput());
      setDirty(false);
    }
  }, [open, category]);
  const set = (patch: Partial<ExpenseCategoryInput>) => {
    setValue((v) => ({ ...v, ...patch }));
    setDirty(true);
  };
  const fields = (value.fields ?? []) as ExpenseCategoryField[];
  const setField = (i: number, patch: Partial<ExpenseCategoryField>) => set({ fields: fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });

  const moneyIn = value.kinds.includes('tender_in');
  const moneyOut = value.kinds.some((k) => k !== 'tender_in');
  const allowed = new Set(['asset', ...(moneyOut ? ['expense', 'cost_of_sales'] : []), ...(moneyIn ? ['income', 'expense'] : [])]);
  const options = (accounts.data ?? []).filter((a) => !a.systemKey && allowed.has(a.type) && a.group !== 'bank_cash');

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={dirty} size="lg" title={category ? `Edit ${category.name}` : 'Add expense category'}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await run(() => (category ? api.put(`/ledger/expense-categories/${category.id}`, value) : api.post('/ledger/expense-categories', value)), {
              success: category ? 'Category saved' : 'Category added',
            });
            onSaved();
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      >
        <DialogBody className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="cat-name">Name</Label>
              <Input id="cat-name" value={value.name} onChange={(e) => set({ name: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="cat-account">Posts to</Label>
              <NativeSelect id="cat-account" value={value.accountId} onChange={(e) => set({ accountId: e.target.value })}>
                <option value="">Choose an account</option>
                {options.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Used for</legend>
              {EXPENSE_KINDS.map((k) => (
                <Tick
                  key={k}
                  id={`cat-kind-${k}`}
                  label={EXPENSE_KIND_LABELS[k]}
                  checked={value.kinds.includes(k)}
                  onChange={(on) => set({ kinds: on ? [...value.kinds, k] : value.kinds.filter((x) => x !== k) })}
                />
              ))}
            </fieldset>
            <div className="flex flex-col gap-2">
              <Tick id="cat-monthly" label="Expected every month (Accounting home says when a month has none)" checked={value.monthly} onChange={(v) => set({ monthly: v })} />
              <Tick id="cat-prepaid" label="Paid in advance for a period, and charged month by month over it" checked={value.prepaid} onChange={(v) => set({ prepaid: v })} />
              <Tick id="cat-active" label="In use (shown on the expense form)" checked={value.isActive} onChange={(v) => set({ isActive: v })} />
              <div className="flex items-center gap-2">
                <Label htmlFor="cat-order" className="font-normal">
                  Position in the list
                </Label>
                <Input id="cat-order" inputMode="numeric" className="w-20 text-right" value={String(value.sortOrder)} onChange={(e) => set({ sortOrder: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Extra fields on the form</h3>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={fields.length >= 8}
                onClick={() => set({ fields: [...fields, { key: '', label: '', type: 'text', required: false }] })}
              >
                <Plus aria-hidden /> Add field
              </Button>
            </div>
            {fields.length === 0 ? (
              <p className="text-sm text-ink-muted">Only the usual date, amount, payee and payment details.</p>
            ) : (
              <div className="space-y-2">
                {fields.map((f, i) => (
                  <div key={i} className="flex flex-wrap items-end gap-2">
                    <div className="flex flex-1 flex-col gap-1">
                      <Label htmlFor={`f-label-${i}`} className="text-xs">
                        Label
                      </Label>
                      <Input
                        id={`f-label-${i}`}
                        value={f.label}
                        // A new field's key follows its label; a saved one keeps its key so old records still read.
                        onChange={(e) => setField(i, { label: e.target.value, ...(category?.fields.some((x) => x.key === f.key) ? {} : { key: fieldKeyFor(e.target.value) }) })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`f-type-${i}`} className="text-xs">
                        Type
                      </Label>
                      <NativeSelect id={`f-type-${i}`} value={f.type} onChange={(e) => setField(i, { type: e.target.value as ExpenseFieldType })}>
                        {EXPENSE_FIELD_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {EXPENSE_FIELD_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                    <div className="pb-2">
                      <Tick id={`f-req-${i}`} label="Required" checked={f.required} onChange={(v) => setField(i, { required: v })} />
                    </div>
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${f.label || 'field'}`} onClick={() => set({ fields: fields.filter((_, j) => j !== i) })}>
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">{category ? 'Save category' : 'Add category'}</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}
