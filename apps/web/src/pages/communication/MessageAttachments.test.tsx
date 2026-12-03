import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiModule from '@/lib/api';

const upload = vi.fn();
const del = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    api: { ...actual.api, upload: (...a: unknown[]) => upload(...a), delete: (...a: unknown[]) => del(...a) },
  };
});

const { ApiError } = await import('@/lib/api');
const { AttachmentPicker, useMessageAttachments } = await import('./MessageAttachments');

let latest: ReturnType<typeof useMessageAttachments>;
function Harness() {
  const state = useMessageAttachments();
  latest = state;
  return <AttachmentPicker state={state} />;
}

const pdf = (name = 'Price list.pdf', bytes = 2048) => new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });

beforeEach(() => {
  upload.mockReset();
  del.mockReset().mockResolvedValue({ removed: true });
});

describe('message attachments', () => {
  it('uploads a picked file and offers its id for sending', async () => {
    upload.mockResolvedValue({ id: 'f1', name: 'Price list.pdf', mimeType: 'application/pdf', sizeBytes: 2048, url: null });
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/attach files/i), pdf());

    expect(await screen.findByText('Price list.pdf')).toBeInTheDocument();
    await waitFor(() => expect(latest.ids).toEqual(['f1']));
    expect(upload).toHaveBeenCalledWith('/messages/attachments', expect.any(FormData));
  });

  it('shows why an upload failed and keeps it out of the message', async () => {
    upload.mockRejectedValue(new ApiError({ status: 422, code: 'VALIDATION_FAILED', message: 'Attach a PDF, an image, or an Office file.' }));
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/attach files/i), pdf('notes.pdf'));

    expect(await screen.findByText('Attach a PDF, an image, or an Office file.')).toBeInTheDocument();
    expect(latest.failed).toBe(true);
    expect(latest.ids).toEqual([]);
  });

  it('refuses a file over the size limit without uploading it', async () => {
    render(<Harness />);

    await userEvent.upload(screen.getByLabelText(/attach files/i), pdf('scan.pdf', 5 * 1024 * 1024));

    expect(screen.getByRole('alert')).toHaveTextContent('"scan.pdf" is larger than 4.0 MB.');
    expect(upload).not.toHaveBeenCalled();
  });

  it('removes a stored file from the server when taken off', async () => {
    upload.mockResolvedValue({ id: 'f1', name: 'Price list.pdf', mimeType: 'application/pdf', sizeBytes: 2048, url: null });
    render(<Harness />);
    await userEvent.upload(screen.getByLabelText(/attach files/i), pdf());
    await waitFor(() => expect(latest.ids).toEqual(['f1']));

    await userEvent.click(screen.getByRole('button', { name: 'Remove Price list.pdf' }));

    expect(screen.queryByText('Price list.pdf')).not.toBeInTheDocument();
    expect(del).toHaveBeenCalledWith('/messages/attachments/f1');
  });
});
