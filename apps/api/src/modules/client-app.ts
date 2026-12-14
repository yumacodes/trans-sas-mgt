import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  APP_ORDER_STAGE_LABELS,
  APP_PAYMENT_METHOD_LABELS,
  appAppleSignInSchema,
  appCodeRequestSchema,
  appCodeVerifySchema,
  appOrderSchema,
  appProfileSchema,
  type AppAccountDto,
  type AppOrderDto,
  type AppOrderStage,
  type AppOrderSummaryDto,
  type AppPaymentMethod,
  type AppProductDto,
  type AppSessionDto,
  type AppShopInfoDto,
} from '@tsm/shared';
import { env } from '../config/env';
import { AppError, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { parse } from '../lib/validate';
import { exchangeAppleCode, revokeAppleToken } from '../services/apple-signin';
import { recordAudit } from '../services/audit';
import { getCompanySettings } from '../services/company-settings';
import { emailConfigured, sendEmail } from '../services/email';
import { pdfCompany } from '../services/pdf-company';
import { renderProformaPdf } from '../services/proforma-pdf';
import { allImageUrls } from '../services/stock-images';
import { loadProforma, proformaToDto } from './proformas';
import { createRequestProforma } from './website';

/**
 * The clients' mobile shop app. Clients are not staff: they have their own accounts and
 * sessions (an opaque token, stored hashed), can only read the listed catalogue with prices,
 * and can only see the orders they placed. Staff permissions never apply here, and a staff
 * token is not accepted, nor is an app token accepted by the staff API.
 */
export const clientAppRouter = Router();

const SESSION_DAYS = 90;
const CODE_MINUTES = 10;
const CODE_ATTEMPTS = 5;
const CODES_PER_HOUR = 5;

const LISTED = { isActive: true, approvalStatus: 'approved', showOnWebsite: true } satisfies Prisma.StockItemWhereInput;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const codeHash = (id: string, code: string) => sha256(`${id}:${code}`);

const limiter = (windowMinutes: number, limit: number, message: string) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', message)),
  });
const catalogueLimiter = limiter(1, 240, 'Too many requests. Wait a minute and try again.');
const codeLimiter = limiter(15, 10, 'Too many sign-in codes were asked for. Wait 15 minutes and try again.');
const verifyLimiter = limiter(15, 30, 'Too many sign-in attempts. Wait 15 minutes and try again.');
const orderLimiter = limiter(60, 20, 'Too many orders in the last hour. Call or WhatsApp us instead.');

/* ---------- Sessions ---------- */

type Account = Prisma.AppAccountGetPayload<object>;

function accountDto(a: Account): AppAccountDto {
  return {
    id: a.id,
    email: a.email,
    fullName: a.fullName,
    organisation: a.organisation,
    phone: a.phone,
    address: a.address,
    taxId: a.taxId,
    complete: Boolean(a.fullName && a.phone),
    signedInWithApple: Boolean(a.appleSub),
  };
}

async function startSession(account: Account, device?: string): Promise<AppSessionDto> {
  const token = randomBytes(32).toString('base64url');
  await prisma.appSession.create({
    data: {
      accountId: account.id,
      tokenHash: sha256(token),
      device: device ?? null,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    },
  });
  await prisma.appAccount.update({ where: { id: account.id }, data: { lastSeenAt: new Date() } });
  return { token, account: accountDto(account) };
}

/** Requires an app session. Sessions slide: each day of use extends them to 90 days. */
async function requireClient(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new AppError('UNAUTHENTICATED', 'Sign in to continue.');
  const session = await prisma.appSession.findUnique({ where: { tokenHash: sha256(token) }, include: { account: true } });
  if (!session || session.expiresAt < new Date()) {
    throw new AppError('SESSION_INVALID', 'Your session has ended. Sign in again to continue.');
  }
  if (Date.now() - session.lastUsedAt.getTime() > 86_400_000) {
    await prisma.appSession.update({
      where: { id: session.id },
      data: { lastUsedAt: new Date(), expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) },
    });
  }
  req.appAccount = session.account;
  req.appSessionId = session.id;
  next();
}

const me = (req: Request) => {
  if (!req.appAccount) throw new AppError('UNAUTHENTICATED', 'Sign in to continue.');
  return req.appAccount;
};

/* ---------- Sign-in with an emailed code ---------- */

function isReviewAccount(email: string) {
  const { APP_REVIEW_EMAIL, APP_REVIEW_CODE } = env();
  return Boolean(APP_REVIEW_EMAIL && APP_REVIEW_CODE && email === APP_REVIEW_EMAIL.toLowerCase());
}

clientAppRouter.post('/auth/code', codeLimiter, async (req, res) => {
  const { email } = parse(appCodeRequestSchema, req.body);
  // The reviewer's demo account uses its fixed code; nothing is sent.
  if (isReviewAccount(email)) return ok(res, { sent: true });
  if (!emailConfigured()) throw new AppError('SERVICE_UNAVAILABLE', 'Sign-in by email is not available right now. Try Sign in with Apple, or call us.');

  const recent = await prisma.appLoginCode.count({ where: { email, createdAt: { gt: new Date(Date.now() - 3_600_000) } } });
  if (recent >= CODES_PER_HOUR) {
    throw new AppError('RATE_LIMITED', 'Several codes were sent to this address in the last hour. Use the latest one, or try again later.');
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const row = await prisma.appLoginCode.create({
    data: { email, codeHash: 'pending', expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) },
  });
  await prisma.appLoginCode.update({ where: { id: row.id }, data: { codeHash: codeHash(row.id, code) } });

  const company = await prisma.companyProfile.findFirst({ select: { name: true } });
  try {
    await sendEmail({
      to: email,
      subject: `${code} is your ${company?.name || 'Trans-SAS'} sign-in code`,
      text: [
        `Your sign-in code is ${code}.`,
        `Enter it in the app within ${CODE_MINUTES} minutes. It works once.`,
        "If you didn't ask for it, you can ignore this email: nobody can sign in without the code.",
      ].join('\n\n'),
    });
  } catch (err) {
    logger.error({ err }, 'app sign-in code email failed');
    await prisma.appLoginCode.delete({ where: { id: row.id } });
    throw new AppError('SERVICE_UNAVAILABLE', "We couldn't send the code just now. Try again in a moment.");
  }
  ok(res, { sent: true });
});

const WRONG_CODE = 'That code is not right, or it has expired. Check the latest email, or ask for a new code.';

clientAppRouter.post('/auth/verify', verifyLimiter, async (req, res) => {
  const { email, code, device } = parse(appCodeVerifySchema, req.body);

  if (isReviewAccount(email)) {
    const expected = Buffer.from(env().APP_REVIEW_CODE!);
    if (!timingSafeEqual(Buffer.from(code), expected)) throw new AppError('VALIDATION_FAILED', WRONG_CODE, { code: WRONG_CODE });
  } else {
    const row = await prisma.appLoginCode.findFirst({
      where: { email, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!row || row.attempts >= CODE_ATTEMPTS) throw new AppError('VALIDATION_FAILED', WRONG_CODE, { code: WRONG_CODE });
    const given = Buffer.from(codeHash(row.id, code));
    if (!timingSafeEqual(given, Buffer.from(row.codeHash))) {
      await prisma.appLoginCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
      throw new AppError('VALIDATION_FAILED', WRONG_CODE, { code: WRONG_CODE });
    }
    // Used once: a second request with the same code finds nothing.
    const used = await prisma.appLoginCode.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (used.count !== 1) throw new AppError('VALIDATION_FAILED', WRONG_CODE, { code: WRONG_CODE });
  }

  const account = await prisma.appAccount.upsert({ where: { email }, update: {}, create: { email } });
  ok(res, await startSession(account, device));
});

/* ---------- Sign in with Apple ---------- */

const appleKeys = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));

clientAppRouter.post('/auth/apple', verifyLimiter, async (req, res) => {
  const input = parse(appAppleSignInSchema, req.body);
  let claims: { sub?: string; email?: unknown; email_verified?: unknown };
  try {
    ({ payload: claims } = await jwtVerify(input.identityToken, appleKeys, {
      issuer: 'https://appleid.apple.com',
      audience: env().APPLE_BUNDLE_ID,
    }));
  } catch (err) {
    logger.warn({ err }, 'apple identity token rejected');
    throw new AppError('UNAUTHENTICATED', 'Sign in with Apple did not work. Try again, or sign in with your email.');
  }
  const sub = claims.sub;
  if (!sub) throw new AppError('UNAUTHENTICATED', 'Sign in with Apple did not work. Try again, or sign in with your email.');
  const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : null;
  const verified = claims.email_verified === true || claims.email_verified === 'true';

  let account = await prisma.appAccount.findUnique({ where: { appleSub: sub } });
  if (!account && email && verified) {
    // An account made earlier with an emailed code is linked to Apple, not duplicated.
    const byEmail = await prisma.appAccount.findUnique({ where: { email } });
    if (byEmail && !byEmail.appleSub) account = await prisma.appAccount.update({ where: { id: byEmail.id }, data: { appleSub: sub } });
  }
  if (!account) {
    if (!email) throw new AppError('VALIDATION_FAILED', 'Apple did not share an email address. Sign in with your email instead.');
    account = await prisma.appAccount.create({ data: { email, appleSub: sub, fullName: input.fullName || null } });
  }
  const refreshToken = await exchangeAppleCode(input.authorizationCode);
  const updates: Prisma.AppAccountUpdateInput = {};
  if (!account.fullName && input.fullName) updates.fullName = input.fullName;
  if (refreshToken) updates.appleRefreshToken = refreshToken;
  if (Object.keys(updates).length) account = await prisma.appAccount.update({ where: { id: account.id }, data: updates });
  ok(res, await startSession(account, input.device));
});

/* ---------- Catalogue (no session needed) ---------- */

const productInclude = {
  category: { select: { name: true } },
  images: {
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    select: { file: { select: { bucket: true, path: true, deletedAt: true } } },
  },
  balances: { select: { quantityOnHand: true, quantityReserved: true } },
} satisfies Prisma.StockItemInclude;

type ProductRow = Prisma.StockItemGetPayload<{ include: typeof productInclude }>;

async function currency() {
  const company = await prisma.companyProfile.findFirst({ select: { defaultCurrency: true } });
  return company?.defaultCurrency || 'GHS';
}

async function toProducts(rows: ProductRow[]): Promise<AppProductDto[]> {
  const [images, cur] = await Promise.all([allImageUrls(rows), currency()]);
  return rows.map((r) => ({
    sku: r.sku,
    name: r.name,
    description: r.description,
    category: r.category?.name ?? null,
    brand: r.brand,
    model: r.model,
    unit: r.unit,
    price: r.sellingPrice.toFixed(2),
    currency: cur,
    inStock: r.balances.some((b) => b.quantityOnHand.minus(b.quantityReserved).gt(0)),
    warrantyMonths: r.warrantyMonths,
    images: images.get(r.id) ?? [],
  }));
}

/** Image links are signed for an hour; a short cache keeps them well inside that. */
const CATALOGUE_CACHE = 'public, max-age=120, stale-while-revalidate=300';

clientAppRouter.get('/shop', catalogueLimiter, async (_req, res) => {
  const [company, settings, groups] = await Promise.all([
    prisma.companyProfile.findFirst(),
    getCompanySettings(prisma),
    prisma.stockItem.groupBy({ by: ['categoryId'], where: LISTED, _count: { _all: true } }),
  ]);
  const names = await prisma.stockCategory.findMany({
    where: { id: { in: groups.map((g) => g.categoryId).filter((id): id is string => Boolean(id)) } },
    select: { id: true, name: true },
  });
  const address = company ? [company.addressLine1, company.addressLine2, company.city, company.region].filter(Boolean).join(', ') : '';
  const dto: AppShopInfoDto = {
    companyName: company?.name || 'Trans-SAS',
    phone: company?.phone ?? null,
    email: company?.email ?? null,
    whatsapp: company?.phone ?? null,
    address: address || null,
    currency: company?.defaultCurrency || 'GHS',
    taxRate: new Prisma.Decimal(settings.defaultTaxRate).toFixed(2),
    categories: groups
      .flatMap((g) => {
        const name = names.find((n) => n.id === g.categoryId)?.name;
        return name ? [{ name, count: g._count._all }] : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
  res.setHeader('Cache-Control', CATALOGUE_CACHE);
  ok(res, dto);
});

clientAppRouter.get('/products', catalogueLimiter, async (_req, res) => {
  const rows = await prisma.stockItem.findMany({ where: LISTED, include: productInclude, orderBy: { name: 'asc' }, take: 1000 });
  res.setHeader('Cache-Control', CATALOGUE_CACHE);
  ok(res, await toProducts(rows));
});

clientAppRouter.get('/products/:sku', catalogueLimiter, async (req, res) => {
  const sku = String(req.params.sku ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9._/-]{1,40}$/.test(sku)) throw notFound('That product');
  const row = await prisma.stockItem.findFirst({ where: { ...LISTED, sku }, include: productInclude });
  if (!row) throw new AppError('NOT_FOUND', 'That product is no longer in the shop.');
  res.setHeader('Cache-Control', CATALOGUE_CACHE);
  ok(res, (await toProducts([row]))[0]);
});

/* ---------- Everything below needs a signed-in client ---------- */

clientAppRouter.post('/auth/signout', requireClient, async (req, res) => {
  await prisma.appSession.deleteMany({ where: { id: req.appSessionId } });
  ok(res, { signedOut: true });
});

clientAppRouter.get('/me', requireClient, (req, res) => {
  ok(res, accountDto(me(req)));
});

clientAppRouter.put('/me', requireClient, async (req, res) => {
  const input = parse(appProfileSchema, req.body);
  const account = await prisma.appAccount.update({
    where: { id: me(req).id },
    data: {
      fullName: input.fullName,
      organisation: input.organisation ?? null,
      phone: input.phone,
      address: input.address ?? null,
      taxId: input.taxId ?? null,
    },
  });
  ok(res, accountDto(account));
});

/**
 * Deletes the account and its personal details (App Store guideline 5.1.1(v)). Orders
 * already placed stay with the company as business records, without the link to the account.
 */
clientAppRouter.delete('/me', requireClient, async (req, res) => {
  const account = me(req);
  // Apple asks apps to revoke Sign in with Apple when the account is deleted.
  await revokeAppleToken(account.appleRefreshToken);
  await prisma.$transaction(async (tx) => {
    await tx.appLoginCode.deleteMany({ where: { email: account.email } });
    await tx.appAccount.delete({ where: { id: account.id } });
    await recordAudit(tx, { actorId: null, requestId: req.id ? String(req.id) : undefined }, {
      action: 'app_account.deleted',
      entityType: 'app_account',
      entityId: account.id,
      summary: 'A client deleted their mobile app account',
    });
  });
  ok(res, { deleted: true });
});

/* ---------- Orders ---------- */

const orderInclude = {
  items: { orderBy: { position: 'asc' as const }, include: { stockItem: { select: { id: true, sku: true, images: productInclude.images } } } },
  sales: {
    where: { status: { in: ['confirmed', 'accepted'] } },
    select: {
      confirmedAt: true,
      total: true,
      payments: { where: { status: 'posted' }, select: { amount: true, paymentDate: true } },
      waybills: { where: { status: { in: ['delivered', 'accepted'] } }, select: { updatedAt: true } },
    },
  },
} satisfies Prisma.ProformaInclude;

type OrderRow = Prisma.ProformaGetPayload<{ include: typeof orderInclude }>;

interface AppOrderMeta {
  delivery?: 'delivery' | 'pickup';
  paymentMethod?: AppPaymentMethod;
  reference?: string | null;
  notes?: string | null;
}

/** Where an order stands, from the proforma and any sale, payments and waybills made from it. */
function stageOf(o: OrderRow) {
  const sale = o.sales[0];
  const paid = o.sales.flatMap((s) => s.payments).reduce((t, p) => t.plus(p.amount), new Prisma.Decimal(0));
  const delivered = o.sales.flatMap((s) => s.waybills)[0];
  const payable = sale ? sale.total : o.total;
  const fullyPaid = paid.gt(0) && paid.gte(payable);
  let stage: AppOrderStage = 'received';
  if (o.status === 'rejected' || o.status === 'expired') stage = 'cancelled';
  else if (delivered) stage = 'delivered';
  else if (fullyPaid) stage = 'paid';
  else if (sale) stage = 'processing';
  else if (o.status === 'issued' || o.status === 'accepted') stage = 'confirmed';
  const lastPayment = o.sales.flatMap((s) => s.payments).sort((a, b) => b.paymentDate.getTime() - a.paymentDate.getTime())[0];
  return {
    stage,
    paid,
    at: {
      received: o.createdAt,
      confirmed: o.status === 'draft' ? null : (o.emailedAt ?? o.updatedAt),
      processing: sale?.confirmedAt ?? null,
      paid: fullyPaid ? (lastPayment?.paymentDate ?? null) : null,
      delivered: delivered?.updatedAt ?? null,
    } as Record<Exclude<AppOrderStage, 'cancelled'>, Date | null>,
  };
}

const NEXT_STEP: Record<AppOrderStage, string> = {
  received: 'Our sales team is checking prices and availability. We will confirm your order and send the proforma invoice with payment details.',
  confirmed: 'Your order is confirmed. Pay using the details on the proforma invoice, or as agreed with our sales team.',
  processing: 'We are preparing your items. We will let you know when they are on the way or ready for pickup.',
  paid: 'Payment received, thank you. We will deliver or have your items ready for pickup soon.',
  delivered: 'Your order has been delivered. Contact us if anything is not right.',
  cancelled: 'This order was cancelled or has expired. Contact us if you still need these items.',
};

async function ordersDto(rows: OrderRow[]): Promise<AppOrderDto[]> {
  const images = await allImageUrls(rows.flatMap((o) => o.items.flatMap((i) => (i.stockItem ? [i.stockItem] : []))));
  return rows.map((o) => {
    const meta = (o.appOrder ?? {}) as AppOrderMeta;
    const { stage, paid, at } = stageOf(o);
    const imageOf = (id: string | undefined) => (id ? (images.get(id)?.[0] ?? null) : null);
    const order: AppOrderDto = {
      id: o.id,
      reference: o.number,
      placedAt: o.createdAt.toISOString(),
      stage,
      itemCount: o.items.length,
      total: o.total.toFixed(2),
      currency: o.currency,
      firstImage: imageOf(o.items[0]?.stockItem?.id),
      nextStep: NEXT_STEP[stage],
      timeline: (['received', 'confirmed', 'processing', 'paid', 'delivered'] as const).map((s) => ({
        stage: s,
        label: APP_ORDER_STAGE_LABELS[s],
        at: at[s]?.toISOString() ?? null,
        done: Boolean(at[s]),
      })),
      items: o.items.map((i) => ({
        sku: i.stockItem?.sku ?? null,
        name: i.name,
        quantity: i.quantity.toString(),
        unit: i.unit,
        unitPrice: i.unitPrice.toFixed(2),
        amount: i.amount.toFixed(2),
        image: imageOf(i.stockItem?.id),
      })),
      subtotal: o.subtotal.toFixed(2),
      tax: o.vatAmount.plus(o.taxAmount).toFixed(2),
      totalIsFinal: o.status !== 'draft',
      paid: paid.toFixed(2),
      delivery: meta.delivery ?? (o.customerAddress ? 'delivery' : 'pickup'),
      address: o.customerAddress,
      paymentMethod: meta.paymentMethod ?? null,
      customerReference: meta.reference ?? null,
      notes: meta.notes ?? null,
      hasDocument: o.status !== 'draft',
    };
    return order;
  });
}

const summary = (o: AppOrderDto): AppOrderSummaryDto => ({
  id: o.id,
  reference: o.reference,
  placedAt: o.placedAt,
  stage: o.stage,
  itemCount: o.itemCount,
  total: o.total,
  currency: o.currency,
  firstImage: o.firstImage,
});

async function ownOrder(req: Request) {
  const id = parse(z.string().uuid(), req.params.id);
  const row = await prisma.proforma.findFirst({ where: { id, appAccountId: me(req).id }, include: orderInclude });
  if (!row) throw notFound('The order');
  return row;
}

clientAppRouter.get('/orders', requireClient, async (req, res) => {
  const rows = await prisma.proforma.findMany({
    where: { appAccountId: me(req).id },
    include: orderInclude,
    orderBy: { createdAt: 'desc' },
    take: 100,
  });
  ok(res, (await ordersDto(rows)).map(summary));
});

clientAppRouter.get('/orders/:id', requireClient, async (req, res) => {
  ok(res, (await ordersDto([await ownOrder(req)]))[0]);
});

clientAppRouter.get('/orders/:id/document', requireClient, async (req, res) => {
  const row = await ownOrder(req);
  if (row.status === 'draft') throw new AppError('INVALID_STATE', 'The proforma invoice is ready once we confirm your order.');
  const proforma = proformaToDto(await loadProforma(row.id));
  const pdf = await renderProformaPdf(proforma, await pdfCompany('Proforma'));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${proforma.number}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf);
});

clientAppRouter.post('/orders', requireClient, orderLimiter, async (req, res) => {
  const account = me(req);
  const input = parse(appOrderSchema, req.body);
  if (!account.fullName || !account.phone) {
    throw new AppError('VALIDATION_FAILED', 'Add your name and phone number before ordering, so we can reach you.');
  }
  const existing = await prisma.proforma.findUnique({ where: { submissionKey: input.submissionKey }, select: { id: true, appAccountId: true } });
  if (existing) {
    if (existing.appAccountId !== account.id) throw new AppError('CONFLICT', 'This order was already sent. Start a new one.');
    return ok(res, (await ordersDto([await ownOrder(Object.assign(req, { params: { id: existing.id } }))]))[0]);
  }
  const order: AppOrderMeta = { delivery: input.delivery, paymentMethod: input.paymentMethod, reference: input.reference ?? null, notes: input.notes ?? null };
  let id: string;
  try {
    ({ id } = await prisma.$transaction((tx) =>
      createRequestProforma(
        tx,
        {
          submissionKey: input.submissionKey,
          name: account.fullName!,
          organisation: account.organisation,
          email: account.email,
          phone: account.phone!,
          delivery: input.delivery,
          address: input.address,
          reference: input.reference,
          taxId: account.taxId,
          notes: input.notes,
          items: input.items,
        },
        {
          requestId: req.id ? String(req.id) : undefined,
          app: {
            accountId: account.id,
            clientId: account.clientId,
            order: order as Prisma.InputJsonValue,
            paymentLabel: APP_PAYMENT_METHOD_LABELS[input.paymentMethod],
          },
        },
      ),
    ));
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError('CONFLICT', 'This order was already sent. Check your orders.');
    }
    throw err;
  }
  const row = await prisma.proforma.findUniqueOrThrow({ where: { id }, include: orderInclude });
  created(res, (await ordersDto([row]))[0]);
});
