import PDFDocument from 'pdfkit';
import { TRANSFER_PRIORITY_LABELS, TRANSFER_STATUS_LABELS, type TransferDto } from '@tsm/shared';
import { collect, contactAndMeta, footers, headerBand, longDate, partyCard, PDF_COLORS, quantityFormat, ruledHead } from './pdf-theme';
import type { PdfCompany } from './proforma-pdf';

const { MUTED, RULE, SHADE, INK, ACCENT } = PDF_COLORS;

const amount = (v: string | null) => (v === null ? '—' : quantityFormat.format(Number(v)));
const stamp = (v: string | null) => (v ? longDate(v.slice(0, 10)) : '');

/**
 * Stock transfer note: travels with the goods. Lists each line through every stage
 * (requested, approved, sent, received) and carries the four sign-offs.
 */
export function renderTransferPdf(t: TransferDto, company: PdfCompany): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    bufferPages: true,
    info: { Title: `Stock transfer ${t.number}`, Author: company.name },
  });
  const done = collect(doc);
  const left = 40;
  const right = doc.page.width - 40;
  const width = right - left;
  const bottomLimit = doc.page.height - 60;

  headerBand(doc, company, 'STOCK TRANSFER', 'TRANSFER NOTE');
  let { bottom: y } = contactAndMeta(doc, company, [
    ['Transfer no.', t.number],
    ['Requested', longDate(t.requestedAt.slice(0, 10))],
    ...(t.neededBy ? ([['Needed by', longDate(t.neededBy)]] as [string, string][]) : []),
    ['Priority', TRANSFER_PRIORITY_LABELS[t.priority]],
    ['Status', TRANSFER_STATUS_LABELS[t.status] + (t.hasDiscrepancy ? ' (short)' : '')],
  ]);

  const half = (width - 12) / 2;
  const transport = [
    t.carrier ? `Carrier: ${t.carrier}` : null,
    t.vehicleNumber ? `Vehicle: ${t.vehicleNumber}` : null,
    t.driverName ? `Driver: ${t.driverName}${t.driverPhone ? ` (${t.driverPhone})` : ''}` : null,
    t.expectedArrival ? `Expected: ${longDate(t.expectedArrival)}` : null,
  ].filter((l): l is string => Boolean(l));
  const fromBottom = partyCard(doc, y, 'FROM', t.fromBranch.name, [`Branch ${t.fromBranch.code}`, ...transport], half);
  doc.save();
  doc.translate(half + 12, 0);
  const toBottom = partyCard(doc, y, 'TO', t.toBranch.name, [`Branch ${t.toBranch.code}`], half);
  doc.restore();
  y = Math.max(fromBottom, toBottom) + 12;

  doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7.5).text('REASON', left, y, { characterSpacing: 1 });
  doc.fillColor(INK).font('Helvetica').fontSize(9.5).text(t.reason, left, doc.y + 2, { width });
  y = doc.y + 14;

  const numW = 26;
  const colW = 62;
  const unitW = 52;
  const nameW = width - numW - unitW - colW * 4;
  const cols = ['ASKED', 'APPROVED', 'SENT', 'RECEIVED'];
  const head = () => {
    ruledHead(doc, left, y, width, 24);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(7.5);
    doc.text('#', left + 6, y + 9, { width: numW - 6 });
    doc.text('ITEM', left + numW, y + 9, { width: nameW - 8 });
    doc.text('UNIT', left + numW + nameW, y + 9, { width: unitW - 6 });
    cols.forEach((c, i) => doc.text(c, left + numW + nameW + unitW + colW * i, y + 9, { width: colW - 6, align: 'right' }));
    y += 24;
  };
  head();
  t.items.forEach((item, i) => {
    const label = `${item.name}\n${item.sku}`;
    doc.font('Helvetica').fontSize(9);
    const rowH = Math.max(doc.heightOfString(label, { width: nameW - 8 }), 12) + 12;
    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = 50;
      head();
      doc.font('Helvetica').fontSize(9);
    }
    if (i % 2 === 1) doc.rect(left, y, width, rowH).fill(SHADE);
    const short = item.receivedQuantity !== null && item.dispatchedQuantity !== null && Number(item.receivedQuantity) < Number(item.dispatchedQuantity);
    doc.fillColor(MUTED).text(String(i + 1), left + 6, y + 6, { width: numW - 6 });
    doc.fillColor(INK).text(item.name, left + numW, y + 6, { width: nameW - 8 });
    doc.fillColor(MUTED).fontSize(7.5).text(item.sku, left + numW, doc.y, { width: nameW - 8 });
    doc.fillColor(INK).fontSize(9).text(item.unit, left + numW + nameW, y + 6, { width: unitW - 6 });
    [item.requestedQuantity, item.approvedQuantity, item.dispatchedQuantity, item.receivedQuantity].forEach((v, c) => {
      doc
        .fillColor(c === 3 && short ? ACCENT : INK)
        .font(c === 3 && short ? 'Helvetica-Bold' : 'Helvetica')
        .text(amount(v), left + numW + nameW + unitW + colW * c, y + 6, { width: colW - 6, align: 'right' });
    });
    y += rowH;
  });
  doc.moveTo(left, y).lineTo(right, y).strokeColor(RULE).lineWidth(1).stroke();
  y += 12;

  const notes: [string, string | null][] = [
    ['Approval note', t.decisionNote],
    ['Dispatch note', t.dispatchNote],
    ['Receipt note', t.receiptNote],
    ['Cancelled', t.cancelReason],
  ];
  for (const [label, text] of notes) {
    if (!text) continue;
    if (y > bottomLimit - 40) {
      doc.addPage();
      y = 50;
    }
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(7.5).text(label.toUpperCase(), left, y, { characterSpacing: 1 });
    doc.fillColor(INK).font('Helvetica').fontSize(9).text(text, left, doc.y + 2, { width });
    y = doc.y + 10;
  }

  // Four sign-offs in two rows.
  const sigW = (width - 30) / 2;
  const blockH = 44;
  let sigY = Math.max(y + 30, doc.page.height - 118 - blockH - 26);
  if (sigY + blockH * 2 > doc.page.height - 56) {
    doc.addPage();
    sigY = doc.page.height - 118 - blockH - 26;
  }
  const sig = (x: number, top: number, label: string, name: string, when: string) => {
    doc.moveTo(x, top).lineTo(x + sigW, top).strokeColor(MUTED).lineWidth(0.75).stroke();
    doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text(label.toUpperCase(), x, top + 5, { width: sigW, characterSpacing: 0.8 });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5).text(name, x, top + 16, { width: sigW * 0.62, lineBreak: false });
    if (when) doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(when, x + sigW * 0.62, top + 17, { width: sigW * 0.38, align: 'right' });
  };
  sig(left, sigY, 'Requested by', t.requestedBy.fullName, stamp(t.requestedAt));
  sig(right - sigW, sigY, t.status === 'rejected' ? 'Rejected by' : 'Approved by', t.decidedBy?.fullName ?? '', stamp(t.decidedAt));
  sig(left, sigY + blockH, 'Dispatched by', t.dispatchedBy?.fullName ?? '', stamp(t.dispatchedAt));
  sig(right - sigW, sigY + blockH, 'Received by', t.receivedBy?.fullName ?? '', stamp(t.receivedAt));

  footers(doc, company, 'Count every item on arrival. Record any shortage or damage when confirming receipt.');
  doc.end();
  return done;
}
