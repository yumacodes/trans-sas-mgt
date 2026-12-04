import { useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type { ResponseStatus } from '@tsm/shared';
import { ConfirmDialog, ReasonDialog } from '@/components/app/dialogs';
import { Button } from '@/components/ui/button';

interface Props {
  /** What is being answered, e.g. "sale" or "purchase order". */
  record: string;
  /** Who answered: the client, or the supplier for purchases. */
  party?: 'client' | 'supplier';
  /** What accepting or rejecting does, shown in the confirmation. */
  acceptNote?: string;
  rejectNote?: string;
  /** Leave out a button the record can't take right now. */
  canAccept?: boolean;
  canReject?: boolean;
  /** Rejections always ask why; price schedules and letters keep it optional. */
  askReason?: boolean;
  onRespond: (status: ResponseStatus, reason?: string) => unknown;
}

/** "Mark accepted" and "Mark rejected", recording the other party's answer to a document. */
export function ResponseActions({
  record,
  party = 'client',
  acceptNote,
  rejectNote,
  canAccept = true,
  canReject = true,
  askReason = true,
  onRespond,
}: Props) {
  const [open, setOpen] = useState<ResponseStatus | null>(null);
  return (
    <>
      {canAccept && (
        <Button variant="secondary" onClick={() => setOpen('accepted')}>
          <ThumbsUp aria-hidden /> Mark accepted
        </Button>
      )}
      {canReject && (
        <Button variant="secondary" onClick={() => setOpen('rejected')}>
          <ThumbsDown aria-hidden /> Mark rejected
        </Button>
      )}
      <ConfirmDialog
        open={open === 'accepted' || (open === 'rejected' && !askReason)}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open === 'rejected' ? `Mark this ${record} rejected?` : `Mark this ${record} accepted?`}
        description={
          open === 'rejected'
            ? (rejectNote ?? `Record that the ${party} turned it down.`)
            : (acceptNote ?? `Record that the ${party} accepted it.`)
        }
        confirmLabel={open === 'rejected' ? 'Mark rejected' : 'Mark accepted'}
        destructive={open === 'rejected'}
        onConfirm={() => open && onRespond(open)}
      />
      {askReason && (
        <ReasonDialog
          open={open === 'rejected'}
          onOpenChange={(o) => !o && setOpen(null)}
          title={`Mark this ${record} rejected?`}
          description={rejectNote ?? `Record that the ${party} turned it down.`}
          label={`Why did the ${party} reject it?`}
          confirmLabel="Mark rejected"
          destructive
          onConfirm={(reason) => onRespond('rejected', reason)}
        />
      )}
    </>
  );
}
