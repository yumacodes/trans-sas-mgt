import { useEffect, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import type { z } from 'zod';
import { journalTemplateInputSchema, type JournalTemplateDto, type JournalTemplateInput } from '@tsm/shared';
import { ConfirmDialog, FormDialog } from '@/components/app/dialogs';
import { Field, FormGrid } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState, ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DialogBody, DialogClose, DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { api, errorMessage } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { zodForm } from '@/lib/zodForm';
import { Loading } from './LedgerReportPages';
import { LedgerTable } from './LedgerTable';
import { accountLabel, useJournalTemplates, useLedgerAccountOptions } from './ledgerData';

const sideList = (t: JournalTemplateDto, side: 'debit' | 'credit') =>
  t.lines
    .filter((l) => l.side === side)
    .map((l) => accountLabel({ code: l.accountCode, name: l.accountName }))
    .join(', ');

export default function TemplatesPage() {
  const templates = useJournalTemplates();
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const [editing, setEditing] = useState<{ open: boolean; template: JournalTemplateDto | null }>({ open: false, template: null });
  const [removing, setRemoving] = useState<JournalTemplateDto | null>(null);

  return (
    <>
      <PageHeader
        title="Journal Templates"
        description="Ready-made lines for the journals you post again and again. Start a journal from one and type only the amounts."
        actions={
          <Button onClick={() => setEditing({ open: true, template: null })}>
            <Plus aria-hidden /> New template
          </Button>
        }
      />
      <Card className="overflow-hidden">
        {templates.isError ? (
          <ErrorState message={errorMessage(templates.error)} onRetry={() => void templates.refetch()} />
        ) : !templates.data ? (
          <Loading />
        ) : templates.data.length === 0 ? (
          <EmptyState title="No templates" description="Add one for a journal you post every month, such as salaries." />
        ) : (
          <LedgerTable
            caption="Journal templates"
            rows={templates.data}
            rowKey={(t) => t.id}
            columns={[
              {
                key: 'name',
                header: 'Template',
                cell: (t) => (
                  <div>
                    <div className="font-medium">{t.name}</div>
                    <div className="text-xs text-ink-subtle">{t.memo}</div>
                  </div>
                ),
              },
              { key: 'debit', header: 'Debit', cell: (t) => <span className="text-xs">{sideList(t, 'debit')}</span> },
              { key: 'credit', header: 'Credit', cell: (t) => <span className="text-xs">{sideList(t, 'credit')}</span> },
              {
                key: 'actions',
                header: '',
                align: 'right',
                cell: (t) => (
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="sm" asChild>
                      <Link to={`/accounting/journals?template=${t.id}`}>Use</Link>
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit ${t.name}`} onClick={() => setEditing({ open: true, template: t })}>
                      <Pencil aria-hidden />
                    </Button>
                    {!t.key && (
                      <Button variant="ghost" size="icon-sm" aria-label={`Remove ${t.name}`} onClick={() => setRemoving(t)}>
                        <Trash2 aria-hidden />
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      <TemplateDialog
        open={editing.open}
        template={editing.template}
        onOpenChange={(open) => setEditing((e) => ({ ...e, open }))}
      />
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove "${removing?.name ?? ''}"?`}
        description="Journals already made from it are not affected."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          const t = removing;
          setRemoving(null);
          if (!t) return;
          try {
            await run(() => api.delete(`/ledger/templates/${t.id}`), { success: 'Template removed' });
            void queryClient.invalidateQueries({ queryKey: qk.ledger });
          } catch {
            // The error dialog already explained the failure.
          }
        }}
      />
    </>
  );
}

type Output = z.output<typeof journalTemplateInputSchema>;
const blank = (side: 'debit' | 'credit') => ({ accountId: '', side, description: '' });

function TemplateDialog({ open, template, onOpenChange }: { open: boolean; template: JournalTemplateDto | null; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const { run } = useOperation();
  const accounts = useLedgerAccountOptions();
  const initial = (): JournalTemplateInput =>
    template
      ? {
          name: template.name,
          memo: template.memo,
          lines: template.lines.map((l) => ({ accountId: l.accountId, side: l.side, description: l.description ?? '' })),
        }
      : { name: '', memo: '', lines: [blank('debit'), blank('credit')] };
  const form = useForm<JournalTemplateInput, unknown, Output>({ resolver: zodForm(journalTemplateInputSchema), defaultValues: initial() });
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const { errors, isDirty } = form.formState;

  useEffect(() => {
    if (open) form.reset(initial());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when the dialog opens
  }, [open, template]);

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await run(() => (template ? api.put(`/ledger/templates/${template.id}`, values) : api.post('/ledger/templates', values)), {
        success: 'Template saved',
      });
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: qk.ledger });
    } catch {
      // The error dialog already explained the failure.
    }
  });
  const linesError = errors.lines as { message?: string; root?: { message?: string } } | undefined;

  return (
    <FormDialog open={open} onOpenChange={onOpenChange} isDirty={isDirty} size="lg" title={template ? `Edit ${template.name}` : 'New template'}>
      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <DialogBody>
          <FormGrid>
            <Field label="Name" error={errors.name?.message} required>
              <Input {...form.register('name')} placeholder="e.g. Monthly internet bill" />
            </Field>
            <Field label="Journal description" error={errors.memo?.message} required>
              <Input {...form.register('memo')} />
            </Field>
          </FormGrid>
          <div className="mt-5 space-y-2">
            {lines.fields.map((field, i) => (
              <div key={field.id} className="grid grid-cols-[minmax(0,2fr)_7rem_minmax(0,1.4fr)_2.25rem] items-start gap-2">
                <div>
                  <NativeSelect aria-label={`Line ${i + 1} account`} {...form.register(`lines.${i}.accountId`)}>
                    <option value="">Choose an account</option>
                    {(accounts.data ?? []).map((a) => (
                      <option key={a.id} value={a.id}>
                        {accountLabel(a)}
                      </option>
                    ))}
                  </NativeSelect>
                  {errors.lines?.[i]?.accountId && <p className="mt-1 text-xs text-danger">{errors.lines[i]?.accountId?.message}</p>}
                </div>
                <NativeSelect aria-label={`Line ${i + 1} side`} {...form.register(`lines.${i}.side`)}>
                  <option value="debit">Debit</option>
                  <option value="credit">Credit</option>
                </NativeSelect>
                <Input aria-label={`Line ${i + 1} note`} placeholder="Note (optional)" {...form.register(`lines.${i}.description`)} />
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${i + 1}`} disabled={lines.fields.length <= 2} onClick={() => lines.remove(i)}>
                  <X aria-hidden />
                </Button>
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => lines.append(blank('debit'))}>
              <Plus aria-hidden /> Add line
            </Button>
            {(linesError?.message || linesError?.root?.message) && <p className="text-sm text-danger">{linesError.message ?? linesError.root?.message}</p>}
          </div>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button type="submit">Save template</Button>
        </DialogFooter>
      </form>
    </FormDialog>
  );
}
