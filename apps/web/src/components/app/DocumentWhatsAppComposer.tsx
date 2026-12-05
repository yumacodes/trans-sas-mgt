import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { WHATSAPP_TEXT_MAX, normalizeWhatsAppNumber } from '@tsm/shared';
import { useAuth } from '@/auth/AuthProvider';
import { Field } from '@/components/app/form';
import { useOperation } from '@/components/app/OperationFeedback';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

interface Props {
  /** e.g. `/sales/123`; the message is posted to `${path}/whatsapp`. */
  path: string;
  number: string;
  /** What the PDF is, for the attach checkbox ("invoice", "receipt"…). */
  documentLabel: string;
  recipientName: string;
  /** The phone number on the record, when there is one. */
  defaultPhone?: string | null;
  /** Opening line of the message, after the greeting. */
  intro: string;
  /** Called after a successful send, e.g. to refresh a proforma that is now issued. */
  onSent?: () => void;
}

/**
 * Writes and sends a WhatsApp message about a document, from the company's WhatsApp number,
 * with its PDF attached by default.
 */
export function DocumentWhatsAppComposer({ path, number, documentLabel, recipientName, defaultPhone, intro, onSent }: Props) {
  const { me } = useAuth();
  const { run } = useOperation();
  const [to, setTo] = useState(defaultPhone ?? '');
  const [message, setMessage] = useState(`Hello ${recipientName},\n\n${intro}\n\nRegards,\n${me?.user.fullName ?? ''}`);
  const [attachPdf, setAttachPdf] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<string | null>(null);
  const normalized = normalizeWhatsAppNumber(to);
  const tooLong = message.length > WHATSAPP_TEXT_MAX;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!normalized) found.to = 'Enter a valid phone number, e.g. 024 123 4567 or +233 24 123 4567.';
    if (!message.trim()) found.message = 'Write a message.';
    else if (tooLong) found.message = `Keep it to ${WHATSAPP_TEXT_MAX} characters or fewer.`;
    setErrors(found);
    if (Object.keys(found).length) return;

    setSent(null);
    try {
      const result = await run(() => api.post<{ to: string }>(`${path}/whatsapp`, { to: normalized, message, attachPdf }), {
        pending: 'Sending on WhatsApp…',
        success: 'Sent on WhatsApp',
      });
      setSent(result?.to ?? normalized);
      onSent?.();
    } catch {
      // The error dialog already explained the failure.
    }
  };

  return (
    <form onSubmit={send} noValidate className="space-y-4">
      <Field
        label="WhatsApp number"
        error={errors.to}
        required
        hint={normalized && normalized !== to.trim() ? `Will be sent to ${normalized}` : 'Local numbers get +233 added.'}
      >
        <Input type="tel" inputMode="tel" placeholder="024 123 4567" value={to} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <Field label="Message" error={errors.message} required>
        <Textarea rows={7} value={message} onChange={(e) => setMessage(e.target.value)} />
      </Field>
      <p className={cn('-mt-2 text-right text-xs', tooLong ? 'text-danger' : 'text-ink-subtle')}>
        {message.length} / {WHATSAPP_TEXT_MAX}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={attachPdf} onCheckedChange={(v) => setAttachPdf(v === true)} />
        Attach the {documentLabel} PDF ({number}.pdf)
      </label>
      <p className="text-xs text-ink-subtle">
        Sent from the company WhatsApp number. If the number isn’t on WhatsApp, the message can’t be delivered.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit">
          <MessageCircle aria-hidden /> Send on WhatsApp
        </Button>
        {sent && (
          <p role="status" className="text-sm text-success">
            Sent to {sent}.
          </p>
        )}
      </div>
    </form>
  );
}
