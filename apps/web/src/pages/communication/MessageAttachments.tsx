import { useCallback, useState } from 'react';
import { AlertCircle, FileText, Loader2, Paperclip, X } from 'lucide-react';
import {
  MESSAGE_ATTACHMENT_ACCEPT,
  MESSAGE_ATTACHMENT_MAX_BYTES,
  MESSAGE_ATTACHMENTS_TOTAL_MAX_BYTES,
  MESSAGE_MAX_ATTACHMENTS,
  type MessageAttachmentDto,
} from '@tsm/shared';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';

export const fileSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const extension = (name: string) => {
  const ext = name.split('.').pop();
  return ext && ext !== name ? ext.slice(0, 4).toUpperCase() : 'FILE';
};

export interface DraftAttachment {
  key: string;
  name: string;
  size: number;
  /** Set once the server has stored the file. */
  id?: string;
  status: 'uploading' | 'ready' | 'failed';
  error?: string;
}

/**
 * Files for the message being written. Each one uploads as soon as it is picked, so the
 * send itself stays a small request and a large file never holds it up.
 */
export function useMessageAttachments() {
  const [files, setFiles] = useState<DraftAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);

  const update = (key: string, change: Partial<DraftAttachment>) =>
    setFiles((list) => list.map((f) => (f.key === key ? { ...f, ...change } : f)));

  const add = (picked: FileList | null) => {
    if (!picked?.length) return;
    const chosen = Array.from(picked);
    const kept = files.filter((f) => f.status !== 'failed');
    if (kept.length + chosen.length > MESSAGE_MAX_ATTACHMENTS) {
      setError(`Attach up to ${MESSAGE_MAX_ATTACHMENTS} files.`);
      return;
    }
    const tooBig = chosen.find((f) => f.size > MESSAGE_ATTACHMENT_MAX_BYTES);
    if (tooBig) {
      setError(`"${tooBig.name}" is larger than ${fileSize(MESSAGE_ATTACHMENT_MAX_BYTES)}.`);
      return;
    }
    const total = [...kept.map((f) => f.size), ...chosen.map((f) => f.size)].reduce((a, b) => a + b, 0);
    if (total > MESSAGE_ATTACHMENTS_TOTAL_MAX_BYTES) {
      setError(`All files together must stay under ${fileSize(MESSAGE_ATTACHMENTS_TOTAL_MAX_BYTES)}.`);
      return;
    }
    setError(null);
    const drafts = chosen.map((file) => ({
      file,
      draft: { key: crypto.randomUUID(), name: file.name, size: file.size, status: 'uploading' as const },
    }));
    setFiles([...kept, ...drafts.map((d) => d.draft)]);
    for (const { file, draft } of drafts) {
      const data = new FormData();
      data.append('file', file);
      api
        .upload<MessageAttachmentDto>('/messages/attachments', data)
        .then((stored) => update(draft.key, { id: stored.id, status: 'ready' }))
        .catch((err: unknown) => update(draft.key, { status: 'failed', error: errorMessage(err) }));
    }
  };

  const remove = (key: string) => {
    const file = files.find((f) => f.key === key);
    setFiles((list) => list.filter((f) => f.key !== key));
    setError(null);
    // Best effort: an upload left behind is cleared by the daily clean-up.
    if (file?.id) void api.delete(`/messages/attachments/${file.id}`).catch(() => undefined);
  };

  const reset = useCallback(() => {
    setFiles([]);
    setError(null);
  }, []);

  return {
    files,
    error,
    add,
    remove,
    reset,
    uploading: files.some((f) => f.status === 'uploading'),
    failed: files.some((f) => f.status === 'failed'),
    ids: files.filter((f) => f.status === 'ready' && f.id).map((f) => f.id!),
  };
}

export function AttachmentPicker({ state }: { state: ReturnType<typeof useMessageAttachments> }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="secondary" size="sm">
          <label className="cursor-pointer">
            <Paperclip aria-hidden /> Attach files
            <input
              type="file"
              multiple
              accept={MESSAGE_ATTACHMENT_ACCEPT}
              className="sr-only"
              onChange={(e) => {
                state.add(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        </Button>
        <span className="text-xs text-ink-subtle">
          PDF, images, Word, Excel or PowerPoint. Up to {MESSAGE_MAX_ATTACHMENTS} files,{' '}
          {fileSize(MESSAGE_ATTACHMENT_MAX_BYTES)} each.
        </span>
      </div>
      {state.error && (
        <p role="alert" className="text-xs text-danger">
          {state.error}
        </p>
      )}
      {state.files.length > 0 && <AttachmentList files={state.files} onRemove={state.remove} />}
    </div>
  );
}

/** Files as cards. With `onRemove` they can be taken off; with `href` they can be opened. */
export function AttachmentList({
  files,
  onRemove,
}: {
  files: (Pick<DraftAttachment, 'key' | 'name' | 'size'> & Partial<DraftAttachment> & { href?: string | null })[];
  onRemove?: (key: string) => void;
}) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {files.map((f) => {
        const failed = f.status === 'failed';
        const name = f.href ? (
          <a href={f.href} target="_blank" rel="noreferrer" className="hover:text-accent hover:underline">
            {f.name}
          </a>
        ) : (
          f.name
        );
        return (
          <li
            key={f.key}
            className={cn(
              'flex items-center gap-3 rounded-xl border bg-surface px-3 py-2.5',
              failed ? 'border-danger/40' : 'border-border',
            )}
          >
            <span
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold tracking-wide',
                failed ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent',
              )}
              aria-hidden
            >
              {f.status === 'uploading' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : failed ? (
                <AlertCircle className="size-4" />
              ) : extension(f.name) === 'FILE' ? (
                <FileText className="size-4" />
              ) : (
                extension(f.name)
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-ink">{name}</span>
              <span className={cn('block truncate text-xs', failed ? 'text-danger' : 'text-ink-subtle')}>
                {failed ? f.error : f.status === 'uploading' ? `Uploading… ${fileSize(f.size)}` : fileSize(f.size)}
              </span>
            </span>
            {onRemove && (
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                className="rounded-md p-1 text-ink-subtle hover:bg-surface-muted hover:text-ink"
                onClick={() => onRemove(f.key)}
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
