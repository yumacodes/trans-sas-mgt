import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { env } from '../config/env';
import { parseSettings } from './company-settings';
import { DEFAULT_LOGO_PNG_BASE64 } from './brand-logo';
import { PDF_COLORS } from './pdf-theme';

/**
 * The branded HTML layout every outgoing email uses: the company header from the PDFs
 * (logo tile on the navy band), the message, the files it carries, and the company's
 * contact details. Built from the same company profile as the PDF letterhead, so a
 * change there shows in both.
 *
 * Email clients ignore most modern CSS, so this is table layout with inline styles only.
 */

export const LOGO_CID = 'brand-logo@trans-sas';
export const LOGO_PNG = Buffer.from(DEFAULT_LOGO_PNG_BASE64, 'base64');

export interface EmailBrand {
  name: string;
  tagline: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
}

const BRAND_TTL_MS = 5 * 60_000;
let cachedBrand: { brand: EmailBrand; at: number } | undefined;

/** Company details for the header and footer. Never fails: a send must not depend on it. */
export async function emailBrand(): Promise<EmailBrand> {
  if (cachedBrand && Date.now() - cachedBrand.at < BRAND_TTL_MS) return cachedBrand.brand;
  const fallbackName = env().MAIL_FROM_NAME || 'Trans-SAS';
  let brand: EmailBrand = { name: fallbackName, tagline: null, address: null, phone: null, email: null, website: null };
  try {
    const company = await prisma.companyProfile.findFirst();
    if (company) {
      const firstPhone = (company.phone ?? '').split(/[,;\n]+/).map((n) => n.trim()).filter(Boolean);
      brand = {
        name: company.legalName || company.name || fallbackName,
        tagline: parseSettings(company.settings).tagline || null,
        address:
          [company.addressLine1, company.addressLine2, company.city, company.country].filter(Boolean).join(', ') || null,
        phone: firstPhone.join(' · ') || null,
        email: company.email || null,
        website: company.website || null,
      };
    }
    cachedBrand = { brand, at: Date.now() };
  } catch (err) {
    logger.warn({ err }, 'email branding unavailable, sending with the plain header');
  }
  return brand;
}

/** Test hook: forget the cached company details. */
export function resetEmailBrandForTests() {
  cachedBrand = undefined;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const LINK_STYLE = `color:${PDF_COLORS.ACCENT};text-decoration:underline`;

/** Escaped text with web addresses and email addresses turned into links. */
function linkify(escaped: string): string {
  return escaped.replace(
    /\b(https?:\/\/[^\s<]+[^\s<.,;:!?)]|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
    (match) => {
      const href = match.includes('@') && !match.startsWith('http') ? `mailto:${match}` : match;
      return `<a href="${href}" style="${LINK_STYLE}">${match}</a>`;
    },
  );
}

const BULLET = /^\s*[-•*]\s+/;

/** Plain text to HTML: paragraphs, line breaks kept, and "- item" lines as a list. */
export function bodyHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((l) => BULLET.test(l))) {
        const items = lines
          .map((l) => `<li style="margin:0 0 6px">${linkify(escapeHtml(l.replace(BULLET, '')))}</li>`)
          .join('');
        return `<ul style="margin:0 0 18px;padding:0 0 0 20px">${items}</ul>`;
      }
      return `<p style="margin:0 0 18px">${linkify(escapeHtml(block)).replace(/\n/g, '<br />')}</p>`;
    })
    .join('');
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fileKind(filename: string): string {
  const ext = filename.split('.').pop();
  return ext && ext !== filename ? ext.slice(0, 4).toUpperCase() : 'FILE';
}

function attachmentsHtml(files: { filename: string; size: number }[]): string {
  if (!files.length) return '';
  const rows = files
    .map(
      (f) => `<tr><td style="padding:6px 0">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border:1px solid ${PDF_COLORS.RULE};border-radius:8px;background:#ffffff">
    <tr>
      <td width="52" style="padding:10px 0 10px 12px" valign="middle">
        <div style="width:40px;height:40px;line-height:40px;border-radius:6px;background:${PDF_COLORS.SHADE};color:${PDF_COLORS.NAVY};font-size:10px;font-weight:700;text-align:center;letter-spacing:.5px">${escapeHtml(fileKind(f.filename))}</div>
      </td>
      <td style="padding:10px 12px" valign="middle">
        <div style="font-size:14px;font-weight:600;color:${PDF_COLORS.INK};word-break:break-all">${escapeHtml(f.filename)}</div>
        <div style="font-size:12px;color:${PDF_COLORS.MUTED};margin-top:2px">${fileSize(f.size)}</div>
      </td>
    </tr>
  </table>
</td></tr>`,
    )
    .join('');
  const label = files.length === 1 ? 'Attached file' : `Attached files (${files.length})`;
  return `<tr><td style="padding:0 36px 28px">
  <div style="font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${PDF_COLORS.MUTED};padding:18px 0 4px;border-top:1px solid ${PDF_COLORS.RULE}">${label}</div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">${rows}</table>
</td></tr>`;
}

function footerHtml(brand: EmailBrand): string {
  const contacts = [
    brand.phone && escapeHtml(brand.phone),
    brand.email && `<a href="mailto:${escapeHtml(brand.email)}" style="color:${PDF_COLORS.MUTED};text-decoration:underline">${escapeHtml(brand.email)}</a>`,
    brand.website &&
      `<a href="${escapeHtml(/^https?:\/\//.test(brand.website) ? brand.website : `https://${brand.website}`)}" style="color:${PDF_COLORS.MUTED};text-decoration:underline">${escapeHtml(brand.website.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>`,
  ].filter(Boolean);
  return `<tr><td style="padding:22px 36px;background:#f7f8fc;border-top:1px solid ${PDF_COLORS.RULE};font-size:12px;line-height:1.6;color:${PDF_COLORS.MUTED}">
  <div style="font-weight:700;color:${PDF_COLORS.INK};font-size:13px">${escapeHtml(brand.name)}</div>
  ${brand.address ? `<div>${escapeHtml(brand.address)}</div>` : ''}
  ${contacts.length ? `<div>${contacts.join(' &nbsp;·&nbsp; ')}</div>` : ''}
</td></tr>`;
}

export interface EmailLayout {
  subject: string;
  text: string;
  attachments: { filename: string; size: number }[];
  brand: EmailBrand;
}

/** The complete HTML document for one email. */
export function renderEmailHtml({ subject, text, attachments, brand }: EmailLayout): string {
  const { NAVY, ACCENT, ON_NAVY, INK } = PDF_COLORS;
  const preheader = escapeHtml(text.replace(/\s+/g, ' ').trim().slice(0, 110));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="light" />
<meta name="supported-color-schemes" content="light" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#eef0f7">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${preheader}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#eef0f7">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e1e4ef;font-family:'Segoe UI',Helvetica,Arial,sans-serif">
  <tr><td style="background:${NAVY};padding:22px 36px">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td valign="middle" style="padding-right:14px">
          <div style="background:#ffffff;border-radius:8px;padding:7px 8px;line-height:0">
            <img src="cid:${LOGO_CID}" width="52" height="27" alt="" style="display:block;border:0" />
          </div>
        </td>
        <td valign="middle">
          <div style="font-size:18px;font-weight:700;color:#ffffff;line-height:1.25">${escapeHtml(brand.name)}</div>
          ${brand.tagline ? `<div style="font-size:12px;color:${ON_NAVY};margin-top:3px">${escapeHtml(brand.tagline)}</div>` : ''}
        </td>
      </tr>
    </table>
  </td></tr>
  <tr><td style="height:4px;line-height:4px;font-size:0;background:${ACCENT}">&nbsp;</td></tr>
  <tr><td style="padding:34px 36px 12px;font-size:15px;line-height:1.65;color:${INK}">
    ${bodyHtml(text)}
  </td></tr>
  ${attachmentsHtml(attachments)}
  ${footerHtml(brand)}
</table>
</td></tr>
</table>
</body>
</html>`;
}
