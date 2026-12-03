import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WEBSITE_ENQUIRY_TOPIC_LABELS } from '@tsm/shared';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader } from '@/components/app/PageHeader';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { formatDate } from '@/lib/format';

interface Enquiry {
  id: string;
  reference: string;
  name: string;
  organisation: string | null;
  email: string;
  phone: string | null;
  topic: keyof typeof WEBSITE_ENQUIRY_TOPIC_LABELS;
  subject: string | null;
  message: string;
  createdAt: string;
  handledAt: string | null;
  handledBy: string | null;
  assignedToId: string | null;
  assignedTo: string | null;
}

export function WebsiteEnquiries() {
  const [status, setStatus] = useState<'open' | 'handled'>('open');
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const { me } = useAuth();
  const key = ['website-enquiries'];
  const query = useQuery({
    queryKey: [...key, status, page],
    queryFn: ({ signal }) => api.get<{ rows: Enquiry[]; hasMore: boolean }>('/website-enquiries', { status, page }, signal),
  });
  const update = useMutation({
    mutationFn: ({ row, assignment }: { row: Enquiry; assignment?: boolean }) => assignment
      ? api.put(`/website-enquiries/${row.id}/assignment`, { claim: !row.assignedToId })
      : api.put(`/website-enquiries/${row.id}`, { handled: !row.handledAt }),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });

  return (
    <section className="space-y-4">
      <PageHeader title="Contact enquiries" description="Messages from the public website." />
      <div className="flex gap-2">
        {(['open', 'handled'] as const).map((value) => (
          <Button key={value} aria-pressed={status === value} variant={status === value ? 'primary' : 'outline'} onClick={() => { setStatus(value); setPage(1); update.reset(); }}>
            {value === 'open' ? 'Open' : 'Handled'}
          </Button>
        ))}
      </div>
      {query.isPending && <p role="status">Loading enquiries…</p>}
      {query.isError && <p role="alert">{errorMessage(query.error)} <Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></p>}
      {update.isError && <p role="alert">{errorMessage(update.error)}</p>}
      {query.data?.rows.length === 0 && <p>No enquiries on this page.</p>}
      {query.data?.rows.map((row) => (
        <article key={row.id} className="space-y-2 rounded-lg border p-4">
          <p className="text-sm text-muted-foreground">{row.reference} · {formatDate(row.createdAt)}</p>
          <h2 className="font-semibold">{row.subject || WEBSITE_ENQUIRY_TOPIC_LABELS[row.topic]}</h2>
          <p>{row.name}{row.organisation ? ` · ${row.organisation}` : ''}</p>
          <p><a className="underline" href={`mailto:${row.email}`}>{row.email}</a>{row.phone ? ` · ${row.phone}` : ''}</p>
          <p className="whitespace-pre-wrap break-words">{row.message}</p>
          {row.handledAt && <p className="text-sm text-muted-foreground">Handled by {row.handledBy} on {formatDate(row.handledAt)}</p>}
          {row.assignedTo && <p className="text-sm text-muted-foreground">Assigned to {row.assignedTo}</p>}
          <div className="flex flex-wrap gap-2">
            {!row.handledAt && (!row.assignedToId || row.assignedToId === me?.user.id) && (
              <Button variant="outline" disabled={update.isPending} onClick={() => update.mutate({ row, assignment: true })}>
                {row.assignedToId ? 'Release' : 'Assign to me'}
              </Button>
            )}
            <Button variant="outline" disabled={update.isPending} onClick={() => update.mutate({ row })}>
              {row.handledAt ? 'Reopen' : 'Mark handled'}
            </Button>
          </div>
        </article>
      ))}
      <div className="flex gap-2">
        <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button variant="outline" disabled={!query.data?.hasMore} onClick={() => setPage(page + 1)}>Next</Button>
      </div>
    </section>
  );
}
