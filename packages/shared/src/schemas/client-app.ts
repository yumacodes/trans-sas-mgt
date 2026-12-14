import { z } from 'zod';
import { optionalText } from './common';
import { WEBSITE_DELIVERY_METHODS, WEBSITE_REQUEST_MAX_LINES, websiteRequestLineSchema, type WebsiteDeliveryMethod } from './website';

/**
 * The clients' mobile shop app talks to /api/v1/app. Clients have their own accounts,
 * separate from staff: they sign in with a code sent to their email or with Apple, browse
 * the catalogue with prices, and place orders. An order becomes a draft proforma, exactly
 * like a website request, which staff check and issue; the client pays once it is confirmed.
 */

const email = z
  .string({ required_error: 'Enter your email address.' })
  .trim()
  .toLowerCase()
  .max(254)
  .email('Enter an email address like name@example.com.');

const phone = z
  .string({ required_error: 'Enter a phone number.' })
  .trim()
  .regex(/^[+()\d\s.-]{7,40}$/, 'Enter a phone number we can reach you on.');

export const appCodeRequestSchema = z.object({ email });
export const appCodeVerifySchema = z.object({
  email,
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email.'),
  device: z.string().trim().max(120).optional(),
});
export const appAppleSignInSchema = z.object({
  identityToken: z.string().min(20).max(5000),
  /** Exchanged for a refresh token, so the Apple link can be revoked when the account is deleted. */
  authorizationCode: z.string().min(10).max(2000).optional(),
  /** Apple sends the name only on the first sign-in, to the app, not in the token. */
  fullName: z.string().trim().max(120).optional(),
  device: z.string().trim().max(120).optional(),
});

export const appProfileSchema = z.object({
  fullName: z.string().trim().min(1, 'Enter your name.').max(120),
  organisation: optionalText(160),
  phone,
  address: optionalText(500),
  taxId: optionalText(40),
});
export type AppProfileInput = z.input<typeof appProfileSchema>;

export const APP_PAYMENT_METHODS = ['momo', 'bank_transfer', 'cash_on_delivery', 'cheque'] as const;
export type AppPaymentMethod = (typeof APP_PAYMENT_METHODS)[number];
export const APP_PAYMENT_METHOD_LABELS: Record<AppPaymentMethod, string> = {
  momo: 'Mobile Money',
  bank_transfer: 'Bank transfer',
  cash_on_delivery: 'Pay on delivery',
  cheque: 'Cheque',
};

export const appOrderSchema = z
  .object({
    submissionKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/, 'Invalid submission key.'),
    items: z
      .array(websiteRequestLineSchema)
      .min(1, 'Add at least one product.')
      .max(WEBSITE_REQUEST_MAX_LINES, `Order at most ${WEBSITE_REQUEST_MAX_LINES} products at once.`),
    delivery: z.enum(WEBSITE_DELIVERY_METHODS),
    address: optionalText(500),
    paymentMethod: z.enum(APP_PAYMENT_METHODS),
    /** The buyer's own tender, LPO or purchase-order reference. */
    reference: optionalText(80),
    notes: optionalText(2000),
  })
  .superRefine((v, ctx) => {
    if (v.delivery === 'delivery' && !v.address) {
      ctx.addIssue({ code: 'custom', path: ['address'], message: 'Enter the delivery address, with a landmark or GPS code.' });
    }
  });
export type AppOrderInput = z.input<typeof appOrderSchema>;

export interface AppAccountDto {
  id: string;
  email: string;
  fullName: string | null;
  organisation: string | null;
  phone: string | null;
  address: string | null;
  taxId: string | null;
  /** True once name and phone are filled in, which ordering needs. */
  complete: boolean;
  signedInWithApple: boolean;
}

export interface AppSessionDto {
  token: string;
  account: AppAccountDto;
}

export interface AppShopInfoDto {
  companyName: string;
  phone: string | null;
  email: string | null;
  whatsapp: string | null;
  address: string | null;
  currency: string;
  /** Levies and VAT added to the subtotal, in percent (e.g. "21.90"). */
  taxRate: string;
  categories: { name: string; count: number }[];
}

export interface AppProductDto {
  sku: string;
  name: string;
  description: string | null;
  category: string | null;
  brand: string | null;
  model: string | null;
  unit: string;
  /** Selling price before tax. */
  price: string;
  currency: string;
  inStock: boolean;
  warrantyMonths: number | null;
  images: string[];
}

export const APP_ORDER_STAGES = ['received', 'confirmed', 'processing', 'paid', 'delivered', 'cancelled'] as const;
export type AppOrderStage = (typeof APP_ORDER_STAGES)[number];
export const APP_ORDER_STAGE_LABELS: Record<AppOrderStage, string> = {
  received: 'Received',
  confirmed: 'Confirmed',
  processing: 'Being prepared',
  paid: 'Paid',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export interface AppOrderSummaryDto {
  id: string;
  reference: string;
  placedAt: string;
  stage: AppOrderStage;
  itemCount: number;
  total: string;
  currency: string;
  firstImage: string | null;
}

export interface AppOrderDto extends AppOrderSummaryDto {
  /** What happens next, in a sentence. */
  nextStep: string;
  timeline: { stage: AppOrderStage; label: string; at: string | null; done: boolean }[];
  items: { sku: string | null; name: string; quantity: string; unit: string; unitPrice: string; amount: string; image: string | null }[];
  subtotal: string;
  tax: string;
  /** Final once confirmed: staff may adjust prices or availability before then. */
  totalIsFinal: boolean;
  paid: string;
  delivery: WebsiteDeliveryMethod;
  address: string | null;
  paymentMethod: AppPaymentMethod | null;
  reference: string;
  customerReference: string | null;
  notes: string | null;
  /** The proforma can be downloaded once staff issue it. */
  hasDocument: boolean;
}
