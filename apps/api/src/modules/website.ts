import { createHash } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  calculateProformaTotals,
  PROFORMA_CURRENCIES,
  WEBSITE_ENQUIRY_TOPIC_LABELS,
  websiteEnquirySchema,
  websiteRequestSchema,
  type ProformaCurrency,
  type WebsiteEnquiryReceiptDto,
  type WebsiteProductDto,
  type WebsiteRequestReceiptDto,
} from '@tsm/shared';
import { AppError, invalidState, notFound } from '../lib/errors';
import { getAuth, requirePermission } from '../middleware/auth';
import { runAfterResponse } from '../lib/background';
import { emailConfigured, sendEmail } from '../services/email';
import { prisma, type Tx } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { parse } from '../lib/validate';
import { recordAudit } from '../services/audit';
import { getCompanySettings } from '../services/company-settings';
import { nextDocumentNumber } from '../services/document-numbers';
import { notifyPermission } from '../services/notifications';
import { allImageUrls } from '../services/stock-images';

/**
 * The public website's door into the system. No session: anyone on the internet can call
 * these routes, so they expose only what the shop window shows (no prices, costs or stock)
 * and accept only one kind of write, a product request.
 *
 * A request becomes a DRAFT proforma with source "website" and no staff author, priced
 * from the stock items' selling prices on the server. Staff with proformas.manage are
 * notified, check it, and issue it. Nothing is sold or reserved by a request.
 */
export const websiteRouter = Router();

/** Only items staff chose to list, and only while they could go on a document. */
const LISTED = { isActive: true, approvalStatus: 'approved', showOnWebsite: true } satisfies Prisma.StockItemWhereInput;

const productInclude = {
  category: { select: { name: true } },
  images: {
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    select: { file: { select: { bucket: true, path: true, deletedAt: true } } },
  },
} satisfies Prisma.StockItemInclude;

type ProductRow = Prisma.StockItemGetPayload<{ include: typeof productInclude }>;

async function toProducts(rows: ProductRow[]): Promise<WebsiteProductDto[]> {
  const images = await allImageUrls(rows);
  return rows.map((r) => ({
    sku: r.sku,
    name: r.name,
    description: r.description,
    category: r.category?.name ?? null,
    brand: r.brand,
    model: r.model,
    unit: r.unit,
    images: images.get(r.id) ?? [],
  }));
}

const catalogueLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', 'Too many requests. Wait a minute and try again.')),
});

/** Image links are signed for an hour; a short public cache keeps them well inside that. */
const CATALOGUE_CACHE = 'public, max-age=120, stale-while-revalidate=300';

websiteRouter.get('/products', catalogueLimiter, async (_req, res) => {
  const rows = await prisma.stockItem.findMany({ where: LISTED, include: productInclude, orderBy: { name: 'asc' }, take: 500 });
  res.setHeader('Cache-Control', CATALOGUE_CACHE);
  ok(res, await toProducts(rows));
});

websiteRouter.get('/products/:sku', catalogueLimiter, async (req, res) => {
  const sku = String(req.params.sku ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9._/-]{1,40}$/.test(sku)) throw new AppError('NOT_FOUND', 'That product could not be found.');
  const row = await prisma.stockItem.findFirst({ where: { ...LISTED, sku }, include: productInclude });
  if (!row) throw new AppError('NOT_FOUND', 'That product could not be found. It may have been removed from the website.');
  res.setHeader('Cache-Control', CATALOGUE_CACHE);
  ok(res, (await toProducts([row]))[0]);
});

/* ---------- Product requests ---------- */

const requestLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError('RATE_LIMITED', 'Too many requests have been sent from here in the last hour. Call or WhatsApp us instead.')),
});

const UNAVAILABLE = 'One of the products in your cart is no longer available. Remove it and send your request again.';

async function existingReceipt(submissionKey: string): Promise<WebsiteRequestReceiptDto | null> {
  const row = await prisma.proforma.findUnique({ where: { submissionKey }, select: { number: true } });
  return row ? { reference: row.number } : null;
}

/** The oldest active branch receives website requests; staff can move the proforma when editing. */
async function receivingBranch(tx: Tx, configuredId?: string | null) {
  if (configuredId) {
    const configured = await tx.branch.findFirst({ where: { id: configuredId, isActive: true }, select: { id: true } });
    if (configured) return configured.id;
  }
  const branch = await tx.branch.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  return branch?.id ?? null;
}

/**
 * Tells the customer their request arrived, from the configured sending mailbox
 * (sales@trans-sas.com in production). It lists what they asked for but no prices:
 * the draft is priced and checked by staff before a proforma is issued.
 */
async function sendRequestConfirmation(
  input: { name: string; email: string; delivery: string },
  receipt: { reference: string; lines: { name: string; unit: string; quantity: string }[] },
) {
  const company = await prisma.companyProfile.findFirst({ select: { name: true, phone: true } });
  const companyName = company?.name || 'Trans-SAS';
  const items = receipt.lines.map((l) => `- ${l.name}: ${l.quantity} ${l.unit}`).join('\n');
  await sendEmail({
    to: input.email,
    toName: input.name,
    subject: `We received your request (${receipt.reference})`,
    text: [
      `Dear ${input.name},`,
      'Thank you for your request. Our sales team has received it and will send you a proforma invoice with prices and availability shortly.',
      `Your reference: ${receipt.reference}\n\nProducts requested:\n${items}`,
      input.delivery === 'delivery' ? 'Fulfilment: delivery to the address you gave.' : 'Fulfilment: pickup in Accra.',
      `Reply to this email if anything needs changing${company?.phone ? `, or call us on ${company.phone}` : ''}.`,
      `Kind regards,\n${companyName} Sales`,
    ].join('\n\n'),
  });
}

export interface OnlineRequest {
  submissionKey: string;
  name: string;
  organisation?: string | null;
  email: string;
  phone: string;
  delivery: 'delivery' | 'pickup';
  address?: string | null;
  reference?: string | null;
  taxId?: string | null;
  notes?: string | null;
  items: { sku: string; quantity: number }[];
}

/**
 * Turns a website request or a client-app order into a draft proforma priced from the
 * stock items' selling prices, and tells the sales staff. Prices never come from the caller.
 */
export async function createRequestProforma(
  tx: Tx,
  input: OnlineRequest,
  opts: { requestId?: string; app?: { accountId: string; clientId: string | null; order: Prisma.InputJsonValue; paymentLabel: string } } = {},
) {
  // The same product twice in one request becomes one line.
  const quantities = new Map<string, number>();
  for (const line of input.items) quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + line.quantity);

  const items = await tx.stockItem.findMany({
    where: { ...LISTED, sku: { in: [...quantities.keys()] } },
    select: { id: true, sku: true, name: true, unit: true, sellingPrice: true },
  });
  if (items.length !== quantities.size) throw new AppError('VALIDATION_FAILED', UNAVAILABLE, { items: UNAVAILABLE });
  const lines = [...quantities].map(([sku, quantity]) => {
    const item = items.find((i) => i.sku === sku)!;
    return { item, quantity: String(quantity), unitPrice: item.sellingPrice.toFixed(2) };
  });

  const [company, settings] = await Promise.all([
    tx.companyProfile.findFirst({ select: { defaultCurrency: true } }),
    getCompanySettings(tx),
  ]);
  const branchId = await receivingBranch(tx, settings.websiteReceivingBranchId);
  const currency: ProformaCurrency = (PROFORMA_CURRENCIES as readonly string[]).includes(company?.defaultCurrency ?? '')
    ? (company!.defaultCurrency as ProformaCurrency)
    : 'GHS';
  const totals = calculateProformaTotals(lines, 0, settings.defaultTaxRate);

  // Link to the client directory when the email matches exactly one active client.
  const matches = await tx.client.findMany({
    where: { status: 'active', email: { equals: input.email, mode: 'insensitive' } },
    select: { id: true },
    take: 2,
  });
  const clientId = opts.app?.clientId ?? (matches.length === 1 ? matches[0]!.id : null);

  const customerName = input.organisation ?? input.name;
  const notes = [
    `${opts.app ? 'Order from the client mobile app' : 'Request from the website'}. Check prices and availability before issuing.`,
    `Contact: ${input.name}${input.organisation ? ` (${input.organisation})` : ''}`,
    input.reference ? `Customer reference (tender / PO): ${input.reference}` : '',
    input.taxId ? `Customer TIN: ${input.taxId}` : '',
    `Fulfilment: ${input.delivery === 'delivery' ? 'deliver to the address above' : 'customer will pick up in Accra'}`,
    opts.app ? `Payment: ${opts.app.paymentLabel}` : '',
      input.notes ? `\nCustomer's note:\n${input.notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const issueDate = new Date(new Date().toISOString().slice(0, 10));
  const number = await nextDocumentNumber(tx, 'proforma', { date: issueDate });
  const proforma = await tx.proforma.create({
    data: {
      number,
      source: 'website',
      submissionKey: input.submissionKey,
        appAccountId: opts.app?.accountId ?? null,
        appOrder: opts.app?.order ?? Prisma.JsonNull,
      branchId,
      issueDate,
      currency,
      clientId,
      customerName,
      customerAddress: input.delivery === 'delivery' ? (input.address ?? null) : null,
      customerEmail: input.email,
      customerPhone: input.phone,
      vatRate: 0,
      taxRate: settings.defaultTaxRate,
      subtotal: totals.subtotal,
      vatAmount: totals.vatAmount,
      taxAmount: totals.taxAmount,
      total: totals.total,
      notes,
      createdById: null,
      items: {
        create: lines.map((line, position) => ({
          position,
          stockItemId: line.item.id,
          name: line.item.name,
          quantity: line.quantity,
          unit: line.item.unit,
          unitPrice: line.unitPrice,
          amount: totals.amounts[position]!,
        })),
      },
    },
    select: { id: true, number: true },
  });

  await recordAudit(tx, { actorId: null, requestId: opts.requestId }, {
    action: opts.app ? 'proforma.app_order' : 'proforma.website_request',
    entityType: 'proforma',
    entityId: proforma.id,
    summary: `${opts.app ? 'App order' : 'Website request'} ${proforma.number} from ${customerName} (${lines.length} product${lines.length === 1 ? '' : 's'})`,
  });
  await notifyPermission(tx, 'proformas.manage', branchId, null, {
    type: 'website_request',
    title: `New ${opts.app ? 'app order' : 'website request'} from ${customerName}`,
    body: `${proforma.number}: ${lines.length} product${lines.length === 1 ? '' : 's'}. Check the prices, then issue it.`,
    link: `/website-requests?open=${proforma.id}`,
    dedupeKey: `website-request:${proforma.id}`,
  });
  return {
    id: proforma.id,
    reference: proforma.number,
    lines: lines.map(({ item, quantity }) => ({ name: item.name, unit: item.unit, quantity })),
  };
}

websiteRouter.post('/requests', requestLimiter, async (req, res) => {
  const input = parse(websiteRequestSchema, req.body);
  // Honeypot filled in: a bot. Refuse without saying why.
  if (input.website) throw new AppError('BAD_REQUEST', 'We could not accept this request.');

  // A resent form (double click, lost response, refresh) gets the original reference back.
  const replay = await existingReceipt(input.submissionKey);
  if (replay) return ok(res, replay);

  try {
    const receipt = await prisma.$transaction((tx) => createRequestProforma(tx, input, { requestId: req.id ? String(req.id) : undefined }));
    created(res, { reference: receipt.reference } satisfies WebsiteRequestReceiptDto);
    // A replay returned earlier, so this runs once per request. The request is already stored,
    // so a mail failure is logged, not shown to the customer as a failed request.
    if (emailConfigured()) {
      runAfterResponse('Website request confirmation email', sendRequestConfirmation(input, receipt));
    }
  } catch (err) {
    // Two copies of the same submission raced; the other one won. Return its reference.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await existingReceipt(input.submissionKey);
      if (winner) return ok(res, winner);
    }
    throw err;
  }
});

/* ---------- Contact-form enquiries ---------- */

const enquiryLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError('RATE_LIMITED', 'Too many messages have been sent from here in the last hour. Call or WhatsApp us instead.')),
});

/** A short reference derived from the submission key, so a resend gets the same one back. */
function enquiryReference(submissionKey: string): string {
  const digest = createHash('sha256').update(submissionKey).digest('base64url').replace(/[^A-Za-z0-9]/g, '');
  return `ENQ-${digest.slice(0, 6).toUpperCase()}`;
}

websiteRouter.post('/enquiries', enquiryLimiter, async (req, res) => {
  const input = parse(websiteEnquirySchema, req.body);
  if (input.website) throw new AppError('BAD_REQUEST', 'We could not accept this message.');

  const reference = enquiryReference(input.submissionKey);
  const topic = WEBSITE_ENQUIRY_TOPIC_LABELS[input.topic];
  const from = `${input.name}${input.organisation ? ` (${input.organisation})` : ''}`;
  const contact = [input.email, input.phone].filter(Boolean).join(' · ');
  const subject = input.subject ? `${topic}: ${input.subject}` : topic;
  const isNew = await prisma.$transaction(async (tx) => {
    const { website: _website, ...enquiry } = input;
    const inserted = await tx.websiteEnquiry.createMany({
      data: [{ ...enquiry, reference }],
      skipDuplicates: true,
    });
    if (!inserted.count) return false;
    await notifyPermission(tx, 'proformas.manage', null, null, {
      type: 'website_enquiry',
      title: `Website message from ${from}`,
      body: `${reference} · ${subject}\n${contact}\n\n${input.message.slice(0, 1500)}${input.message.length > 1500 ? '…' : ''}`,
      link: '/website-requests?tab=enquiries',
      dedupeKey: `website-enquiry:${input.submissionKey}`,
    });
    await recordAudit(tx, { actorId: null, requestId: req.id ? String(req.id) : undefined }, {
      action: 'website.enquiry',
      entityType: 'website_enquiry',
      entityId: reference,
      summary: `Website message ${reference} from ${from} (${topic})`,
    });
    return true;
  });

  // The inbox copy is a convenience: the message is already stored for staff, so a mail
  // failure is logged rather than shown to the visitor as a failed send.
  if (isNew && emailConfigured()) {
    runAfterResponse('Website enquiry email copy', (async () => {
      const company = await prisma.companyProfile.findFirst({ select: { email: true } });
      if (company?.email) {
        await sendEmail({
          to: company.email,
          subject: `[Website] ${subject} (${reference})`,
          text: `From: ${from}\nEmail: ${input.email}${input.phone ? `\nPhone: ${input.phone}` : ''}\n\n${input.message}`,
        });
      }
    })());
  }

  created(res, { reference } satisfies WebsiteEnquiryReceiptDto);
});

export const websiteEnquiriesRouter = Router();
websiteEnquiriesRouter.use(requirePermission('proformas.manage'));

const enquiryFields = {
  id: true, reference: true, name: true, organisation: true, email: true,
  phone: true, topic: true, subject: true, message: true, createdAt: true,
  handledAt: true, handledBy: true, assignedToId: true, assignedTo: true,
} satisfies Prisma.WebsiteEnquirySelect;

websiteEnquiriesRouter.get('/', async (req, res) => {
  const { page, status } = parse(z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    status: z.enum(['open', 'handled']).default('open'),
  }), req.query);
  const rows = await prisma.websiteEnquiry.findMany({
    where: { handledAt: status === 'open' ? null : { not: null } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: enquiryFields,
    skip: (page - 1) * 20,
    take: 21,
  });
  ok(res, { rows: rows.slice(0, 20), hasMore: rows.length > 20 });
});

websiteEnquiriesRouter.put('/:id', async (req, res) => {
  const id = parse(z.string().uuid(), req.params.id);
  const { handled } = parse(z.object({ handled: z.boolean() }), req.body);
  const ctx = getAuth(req);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.websiteEnquiry.updateMany({
      where: { id, handledAt: handled ? null : { not: null } },
      data: { handledAt: handled ? new Date() : null, handledBy: handled ? ctx.fullName : null },
    });
    if (claimed.count) {
      await recordAudit(tx, { actorId: ctx.profileId, requestId: req.id ? String(req.id) : undefined }, {
        action: handled ? 'website.enquiry_handled' : 'website.enquiry_reopened',
        entityType: 'website_enquiry',
        entityId: id,
        summary: handled ? 'Website enquiry marked handled' : 'Website enquiry reopened',
      });
    } else if (!(await tx.websiteEnquiry.findUnique({ where: { id }, select: { id: true } }))) {
      throw notFound('Website enquiry');
    }
  });
  ok(res, { id });
});

websiteEnquiriesRouter.put('/:id/assignment', async (req, res) => {
  const id = parse(z.string().uuid(), req.params.id);
  const { claim } = parse(z.object({ claim: z.boolean() }), req.body);
  const ctx = getAuth(req);
  await prisma.$transaction(async (tx) => {
    const assigned = await tx.websiteEnquiry.updateMany({
      where: { id, handledAt: null, assignedToId: claim ? null : ctx.profileId },
      data: { assignedToId: claim ? ctx.profileId : null, assignedTo: claim ? ctx.fullName : null },
    });
    if (assigned.count) {
      await recordAudit(tx, { actorId: ctx.profileId, requestId: req.id ? String(req.id) : undefined }, {
        action: claim ? 'website.enquiry_claimed' : 'website.enquiry_released',
        entityType: 'website_enquiry',
        entityId: id,
        summary: claim ? 'Website enquiry claimed' : 'Website enquiry released',
      });
      return;
    }
    const current = await tx.websiteEnquiry.findUnique({ where: { id }, select: { handledAt: true, assignedToId: true } });
    if (!current) throw notFound('Website enquiry');
    if (current.handledAt || current.assignedToId !== (claim ? ctx.profileId : null)) {
      throw invalidState('This enquiry’s assignment or status changed. Refresh the list and try again.');
    }
  });
  ok(res, { id });
});
