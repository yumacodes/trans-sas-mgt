import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Plus } from 'lucide-react';
import type { z } from 'zod';
import {
  CASH_FLOW_CLASSES,
  CASH_FLOW_CLASS_LABELS,
  LEDGER_ACCOUNT_TYPE_LABELS,
  LEDGER_ACCOUNT_TYPES,
  LEDGER_CODE_PREFIX,
  LEDGER_GROUP_LABELS,
  LEDGER_GROUPS_BY_TYPE,
  ledgerAccountInputSchema,
  ledgerAccountUpdateSchema,
  type LedgerAccountDto,
  type LedgerAccountInput,
  type LedgerAccountUpdateInput,
} from '@tsm/shared';
import { FormDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { zodForm } from '@/lib/zodForm';
import { LedgerTable } from './LedgerTable';
import { ghs, useLedgerAccounts } from './ledgerData';

export default function ChartOfAccountsPage() {
  const accounts = useLedgerAccounts();
  const [dialog, setDialog] = useState<{ open: boolean; account: LedgerAccountDto | null }>({ open: false, account: null });
  const [showInactive, setShowInactive] = useState(false);

  const sections = useMemo(() => {
    const rows = (accounts.data ?? []).filter((a) => showInactive || a.isActive);
    return LEDGER_ACCOUNT_TYPES.map((type) => ({ type, rows: rows.filter((a) => a.type === type) })).filter((s) => s.rows.length);
  }, [accounts.data, showInactive]);

  return (
    <>
      <PageHeader
        title="Chart of Accounts"
        description="Every account the books use, numbered by type: 1 assets, 2 liabilities, 3 equity, 4 income, 5 cost of sales, 6 expenses. Balances are posted entries to date."
        actions={
          <Button onClick={() => setDialog({ open: true, account: null })}>
            <Plus aria-hidden /> New account
          </Button>
        }
      />
      <label className="mb-3 inline-flex items-center gap-2 text-sm text-ink-muted">
        <Switch checked={showInactive} onCheckedChange={setShowInactive} aria-label="Show inactive accounts" />
        Show inactive accounts
      </label>
      {accounts.isError ? (
        <ErrorState message={errorMessage(accounts.error)} onRetry={() => void accounts.refetch()} />
      ) : accounts.isPending ? (
        <Card className="space-y-2 p-5">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-5 w-full" />
          ))}
        </Card>
      ) : sections.length === 0 ? (
        <EmptyState title="No accounts" description="Add the first account to start the books." />
      ) : (
        <div className="space-y-5">
          {sections.map((s) => (
            <Card key={s.type} className="overflow-hidden">
              <h2 className="border-b border-border/70 px-5 py-3 text-sm font-semibold text-ink">{LEDGER_ACCOUNT_TYPE_LABELS[s.type]}</h2>
              <LedgerTable
                caption={`${LEDGER_ACCOUNT_TYPE_LABELS[s.type]} accounts`}
                rows={s.rows}
                rowKey={(a) => a.id}
                rowClassName={(a) => (a.isPosting ? undefined : 'bg-surface-muted/40 font-semibold')}
                columns={[
                  { key: 'code', header: 'Code', className: 'font-mono w-20', cell: (a) => a.code },
                  {
                    key: 'name',
                    header: 'Account',
                    cell: (a) => (
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" className="text-left font-medium text-accent hover:underline" onClick={() => setDialog({ open: true, account: a })}>
                          {a.name}
                        </button>
                        {!a.isPosting && <Badge>Heading</Badge>}
                        {a.systemKey && <Badge tone="info">Automatic</Badge>}
                        {!a.isActive && <Badge tone="warning">Inactive</Badge>}
                      </div>
                    ),
                  },
                  { key: 'group', header: 'Group', cell: (a) => LEDGER_GROUP_LABELS[a.group] },
                  {
                    key: 'balance',
                    header: 'Balance',
                    align: 'right',
                    cell: (a) =>
                      a.isPosting ? (
                        <Link to={`/accounting/general-ledger?account=${a.id}`} className="hover:underline">
                          {ghs(a.balance, { brackets: true })}
                        </Link>
                      ) : (
                        ''
                      ),
                  },
                ]}
              />
            </Card>
          ))}
          <p className="text-xs text-ink-muted">
            Brackets are credit balances. Accounts marked Automatic are used by the postings from sales, payments, expenses and stock, so they can be renamed but not deactivated.
          </p>
        </div>
      )}
      <AccountDialog open={dialog.open} account={dialog.account} onOpenChange={(open) => setDialog((d) => ({ ...d, open }))} />
    </>
  );
}

function AccountDialog({ open, onOpenChange, account }: { open: boolean; onOpenChange: (open: boolean) => void; account: LedgerAccountDto | null }) {
  return account ? (
    <EditAccountDialog open={open} onOpenChange={onOpenChange} account={account} />
  ) : (
    <NewAccountDialog open={open} onOpenChange={onOpenChange} />
  );
}

function NewAccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const blank: LedgerAccountInput = { code: '', name: '', type: 'expense', group: 'expense', isPosting: true, description: '' };
  const form = useForm<LedgerAccountInput, unknown, z.output<typeof ledgerAccountInputSchema>>({
    resolver: zodForm(ledgerAccountInputSchema),
    defaultValues: blank,
  });
  const { errors, isDirty } = form.formState;
  const type = form.watch('type');

  useEffect(() => {
    if (open) form.reset(blank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await run(() => api.post('/ledger/accounts', values), { success: `Account ${values.code} added` });
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: qk.ledger });
    } catch {
      // The error dialog already explained the failure.
    }
  });

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={isDirty} size="md" title="New account" description="Its code starts with the digit for its type.">
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          <FormGrid>
            <Field label="Type" error={errors.type?.message} required>
              <NativeSelect
                {...form.register('type', {
                  onChange: (e) => form.setValue('group', LEDGER_GROUPS_BY_TYPE[e.target.value as keyof typeof LEDGER_GROUPS_BY_TYPE][0]!),
                })}
              >
                {LEDGER_ACCOUNT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {LEDGER_ACCOUNT_TYPE_LABELS[t]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Group" error={errors.group?.message} required>
              <NativeSelect {...form.register('group')}>
                {LEDGER_GROUPS_BY_TYPE[type].map((g) => (
                  <option key={g} value={g}>
                    {LEDGER_GROUP_LABELS[g]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Code" error={errors.code?.message} required hint={`4 digits starting with ${LEDGER_CODE_PREFIX[type]}`}>
              <Input inputMode="numeric" maxLength={4} className="font-mono" {...form.register('code')} />
            </Field>
            <Field label="Name" error={errors.name?.message} required>
              <Input {...form.register('name')} />
            </Field>
            <Field label="Description" error={errors.description?.message} className="sm:col-span-2">
              <Textarea rows={2} {...form.register('description')} />
            </Field>
            <label className="inline-flex items-center gap-2 text-sm text-ink sm:col-span-2">
              <Switch checked={!form.watch('isPosting')} onCheckedChange={(v) => form.setValue('isPosting', !v, { shouldDirty: true })} />
              A heading only (nothing is posted to it directly)
            </label>
          </FormGrid>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">Add account</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}

function EditAccountDialog({ open, onOpenChange, account }: { open: boolean; onOpenChange: (open: boolean) => void; account: LedgerAccountDto }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const values = (a: LedgerAccountDto): LedgerAccountUpdateInput => ({
    name: a.name,
    description: a.description ?? '',
    isActive: a.isActive,
    cashFlowClass: a.cashFlowClass,
  });
  const form = useForm<LedgerAccountUpdateInput, unknown, z.output<typeof ledgerAccountUpdateSchema>>({
    resolver: zodForm(ledgerAccountUpdateSchema),
    defaultValues: values(account),
  });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (open) form.reset(values(account));
  }, [open, account, form]);

  const onSubmit = form.handleSubmit(async (input) => {
    try {
      await run(() => api.put(`/ledger/accounts/${account.id}`, input), { success: 'Account saved' });
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: qk.ledger });
    } catch {
      // The error dialog already explained the failure.
    }
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      isDirty={isDirty}
      size="md"
      title={`${account.code} ${account.name}`}
      description={`${LEDGER_ACCOUNT_TYPE_LABELS[account.type]} · ${LEDGER_GROUP_LABELS[account.group]}. The code and type can't change once set.`}
    >
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          <FormGrid>
            <Field label="Name" error={errors.name?.message} required className="sm:col-span-2">
              <Input {...form.register('name')} />
            </Field>
            <Field label="Description" error={errors.description?.message} className="sm:col-span-2">
              <Textarea rows={2} {...form.register('description')} />
            </Field>
            {account.group !== 'bank_cash' && (
              <Field
                label="In the Statement of Cash Flows"
                error={errors.cashFlowClass?.message}
                className="sm:col-span-2"
                hint="Where money paid or received against this account is shown."
              >
                <NativeSelect {...form.register('cashFlowClass')}>
                  {CASH_FLOW_CLASSES.map((c) => (
                    <option key={c} value={c}>
                      {CASH_FLOW_CLASS_LABELS[c]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <label className="inline-flex items-center gap-2 text-sm text-ink sm:col-span-2">
              <Switch
                checked={form.watch('isActive')}
                disabled={Boolean(account.systemKey)}
                onCheckedChange={(v) => form.setValue('isActive', v, { shouldDirty: true })}
              />
              Active{account.systemKey ? ' (used by the automatic postings)' : ''}
            </label>
          </FormGrid>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">Save changes</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}
