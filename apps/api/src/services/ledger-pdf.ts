import PDFDocument from 'pdfkit';
import type { StatementDto, StatementRowDto } from '@tsm/shared';
import { amountFormat, collect, contactAndMeta, footers, headerBand, PDF_COLORS, ruledHead } from './pdf-theme';
import type { PdfCompany } from './proforma-pdf';

/**
 * Printed books: the financial statements, the Trial Balance, the General Ledger and single
 * journals. Each is described as a table of styled rows, then laid out the same way, on the
 * company letterhead.
 */

export type PrintRowStyle = 'heading' | 'line' | 'detail' | 'subtotal' | 'total' | 'muted';

export interface LedgerPrintable {
  title: string;
  /** Shown under the title in the header band. */
  subtitle: string;
  meta: [string, string][];
  landscape?: boolean;
  columns: { label: string; align: 'left' | 'right'; weight: number }[];
  rows: { cells: string[]; style: PrintRowStyle }[];
  notes: string[];
}

const { MUTED, RULE, SHADE, INK, NAVY } = PDF_COLORS;

/** Accountants' style: negatives in brackets, blank for nothing. */
export function printAmount(value: string | null | undefined) {
  if (value === null || value === undefined || value === '') return '';
  const n = Number(value);
  if (n === 0) return '-';
  return n < 0 ? `(${amountFormat.format(-n)})` : amountFormat.format(n);
}

export function renderLedgerPdf(doc: LedgerPrintable, company: PdfCompany): Promise<Buffer> {
  const pdf = new PDFDocument({
    size: 'A4',
    layout: doc.landscape ? 'landscape' : 'portrait',
    margin: 40,
    bufferPages: true,
    info: { Title: doc.title, Author: company.name },
  });
  const done = collect(pdf);
  const left = 40;
  const right = pdf.page.width - 40;
  const width = right - left;
  const bottomLimit = pdf.page.height - 64;

  headerBand(pdf, company, 'ACCOUNTS', undefined, { compact: true });
  let { bottom: y } = contactAndMeta(pdf, company, doc.meta, { compact: true });
  // The document's own title in the body, where a long name has room.
  pdf.fillColor(NAVY).font('Helvetica-Bold').fontSize(15).text(doc.title, left, y, { width });
  pdf.fillColor(MUTED).font('Helvetica').fontSize(9.5).text(doc.subtitle, left, pdf.y + 2, { width });
  y = pdf.y + 12;

  const totalWeight = doc.columns.reduce((s, c) => s + c.weight, 0);
  const widths = doc.columns.map((c) => (c.weight / totalWeight) * width);
  const xs: number[] = [];
  widths.reduce((x, w) => (xs.push(x), x + w), left);

  const head = () => {
    ruledHead(pdf, left, y, width, 20);
    pdf.fillColor(INK).font('Helvetica-Bold').fontSize(7.5);
    doc.columns.forEach((c, i) =>
      pdf.text(c.label.toUpperCase(), xs[i]! + 4, y + 7, { width: widths[i]! - 8, align: c.align, lineBreak: false }),
    );
    y += 22;
  };

  const font = (style: PrintRowStyle) => (style === 'line' || style === 'detail' || style === 'muted' ? 'Helvetica' : 'Helvetica-Bold');
  const size = (style: PrintRowStyle) => (style === 'heading' ? 9 : style === 'detail' || style === 'muted' ? 7.5 : 8.5);

  const line = (r: LedgerPrintable['rows'][number], shade: boolean) => {
    pdf.font(font(r.style)).fontSize(size(r.style));
    const indent = (i: number) => (i === 0 && r.style === 'detail' ? 14 : 0);
    const h =
      Math.max(...doc.columns.map((_, i) => pdf.heightOfString(r.cells[i] ?? '', { width: widths[i]! - 8 - indent(i) })), 10) +
      (r.style === 'heading' ? 10 : 7);
    if (y + h > bottomLimit) {
      pdf.addPage();
      y = 40;
      head();
      pdf.font(font(r.style)).fontSize(size(r.style));
    }
    if (r.style === 'total') {
      pdf.rect(left, y, width, h).fill(SHADE);
    } else if (shade) {
      pdf.rect(left, y, width, h).fill('#fafbff');
    }
    if (r.style === 'subtotal' || r.style === 'total') {
      pdf.moveTo(left, y).lineTo(right, y).strokeColor(r.style === 'total' ? INK : RULE).lineWidth(r.style === 'total' ? 0.9 : 0.6).stroke();
    }
    pdf.fillColor(r.style === 'heading' ? NAVY : r.style === 'muted' || r.style === 'detail' ? MUTED : INK);
    doc.columns.forEach((c, i) =>
      pdf.text(r.cells[i] ?? '', xs[i]! + 4 + indent(i), y + (r.style === 'heading' ? 7 : 4), {
        width: widths[i]! - 8 - indent(i),
        align: c.align,
      }),
    );
    y += h;
  };

  head();
  if (doc.rows.length === 0) {
    pdf.fillColor(MUTED).font('Helvetica').fontSize(9).text('Nothing is posted for this period.', left, y + 8);
    y = pdf.y + 8;
  }
  doc.rows.forEach((r, i) => line(r, r.style === 'line' && i % 2 === 1));

  y += 14;
  if (doc.notes.length && y > bottomLimit - 50) {
    pdf.addPage();
    y = 40;
  }
  pdf.fillColor(MUTED).font('Helvetica').fontSize(7.5);
  for (const note of doc.notes) {
    pdf.text(`• ${note}`, left, y, { width });
    y = pdf.y + 2;
  }

  footers(pdf, company);
  pdf.end();
  return done;
}

const STYLE: Record<StatementRowDto['kind'], PrintRowStyle> = {
  heading: 'heading',
  line: 'line',
  detail: 'detail',
  subtotal: 'subtotal',
  total: 'total',
  ratio: 'muted',
  estimate: 'muted',
};

function statementCells(r: StatementRowDto) {
  return [r.label, ...r.values.map((v) => (r.kind === 'ratio' ? (v === null ? '' : `${Number(v).toFixed(1)}%`) : printAmount(v)))];
}

/** A financial statement as a printable table. */
export function statementPrintable(s: StatementDto): LedgerPrintable {
  const amountColumns = s.columns.map((c) => ({ label: c.label, align: 'right' as const, weight: 1.15 }));
  const rows: LedgerPrintable['rows'] = s.rows.map((r) => ({ cells: statementCells(r), style: STYLE[r.kind] }));
  if (s.reconciliation?.length) {
    rows.push({ cells: [''], style: 'line' });
    rows.push({ cells: ['Reconciliation: profit to net cash from operating activities'], style: 'heading' });
    rows.push(...s.reconciliation.map((r) => ({ cells: statementCells(r), style: STYLE[r.kind] })));
  }
  const failed = s.checks.filter((c) => !c.ok).map((c) => `Check failed: ${c.detail}`);
  return {
    title: s.title,
    subtitle: s.period,
    meta: [
      ...(s.branchName ? ([['Branch', s.branchName]] as [string, string][]) : []),
      ['Currency', 'GHS'],
      ['Printed', s.generatedAt.slice(0, 16).replace('T', ' ')],
    ],
    landscape: s.columns.length > 4,
    columns: [{ label: '', align: 'left', weight: s.columns.length > 4 ? 2.4 : 3.2 }, ...amountColumns],
    rows,
    notes: [...failed, ...s.notes],
  };
}
