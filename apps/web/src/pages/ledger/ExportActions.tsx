import { useState } from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { reportFailure } from '@/components/app/OperationFeedback';
import { Button } from '@/components/ui/button';
import { downloadFile, errorMessage, printFile } from '@/lib/api';

/** Print and PDF from the server (letterhead), Excel built here. */
export function ExportActions({ pdfPath, filename, onExcel }: { pdfPath: string; filename: string; onExcel?: () => void }) {
  const [busy, setBusy] = useState<'print' | 'pdf' | null>(null);
  const act = async (mode: 'print' | 'pdf') => {
    setBusy(mode);
    try {
      if (mode === 'print') await printFile(pdfPath);
      else await downloadFile(pdfPath, `${filename}.pdf`);
    } catch (error) {
      reportFailure(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex gap-2 print:hidden">
      <Button variant="secondary" onClick={() => void act('print')} disabled={busy !== null}>
        <Printer aria-hidden /> {busy === 'print' ? 'Preparing…' : 'Print'}
      </Button>
      <Button variant="secondary" onClick={() => void act('pdf')} disabled={busy !== null}>
        <Download aria-hidden /> {busy === 'pdf' ? 'Preparing…' : 'PDF'}
      </Button>
      {onExcel && (
        <Button variant="secondary" onClick={onExcel}>
          <FileSpreadsheet aria-hidden /> Excel
        </Button>
      )}
    </div>
  );
}

