import { z } from 'zod';

/** Treats an unset, empty or whitespace-only variable as absent. */
const optionalEnv = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().trim().optional(),
);

const optionalEmailEnv = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().trim().email('must be an email address').optional(),
);

/**
 * Server configuration, validated once at start-up. Secrets stay server-side; nothing
 * here is ever sent to the browser.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

    SUPABASE_URL: z.string().url('SUPABASE_URL must be a URL'),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1, 'SUPABASE_SERVICE_ROLE_KEY is required'),
    /** Public anon key, used for user sign-in calls. Defaults to VITE_SUPABASE_ANON_KEY. */
    SUPABASE_ANON_KEY: z.string().min(1, 'SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY) is required'),
    /**
     * Legacy HS256 JWT secret. When set, access tokens are verified with it; otherwise
     * they are verified against the project's JWKS (asymmetric signing keys).
     */
    SUPABASE_JWT_SECRET: z.string().optional(),
    SUPABASE_STORAGE_BUCKET: z.string().default('business-documents'),

    /** Comma-separated list of browser origins allowed to call the API. */
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    /**
     * Comma-separated origins of the public website (trans-sas-main). They may call the
     * /public routes only: the catalogue and product requests. Empty = website disabled.
     */
    WEBSITE_ORIGINS: z.string().default(''),
    /** Public URL of the web app, used for password-reset redirects. */
    APP_URL: z.string().url().default('http://localhost:5173'),
    /**
     * Client mobile app. APPLE_BUNDLE_ID is the iOS bundle identifier that Sign in with Apple
     * tokens must be issued for. APP_REVIEW_EMAIL and APP_REVIEW_CODE give Apple's reviewers a
     * fixed sign-in code for one demo account, since they cannot read that inbox.
     */
    APPLE_BUNDLE_ID: z.string().default('com.transsas.shop'),
    /**
     * A Sign in with Apple key from the Apple Developer account (Certificates, IDs & Profiles →
     * Keys). With all three set, deleting an app account also revokes its Apple sign-in, as
     * Apple's review guidelines require. APPLE_PRIVATE_KEY is the .p8 file's text; "\n" is allowed.
     */
    APPLE_TEAM_ID: optionalEnv,
    APPLE_KEY_ID: optionalEnv,
    APPLE_PRIVATE_KEY: optionalEnv,
    APP_REVIEW_EMAIL: optionalEmailEnv,
    APP_REVIEW_CODE: z
      .string()
      .regex(/^\d{6}$/)
      .optional()
      .or(z.literal('').transform(() => undefined)),
    /** Number of reverse proxies in front of the API (for rate limiting by client IP). */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    /**
     * Outbound email (the Communication module). Email is optional: without SMTP_HOST
     * and MAIL_FROM_EMAIL the app runs normally and the Communication page shows a
     * setup notice instead of pretending that messages were sent.
     */
    SMTP_HOST: optionalEnv,
    SMTP_PORT: z.coerce.number().int().positive().max(65535).default(587),
    /** Implicit TLS. Defaults to true on port 465, STARTTLS otherwise. */
    SMTP_SECURE: z.enum(['true', 'false']).optional(),
    SMTP_USER: optionalEnv,
    SMTP_PASS: optionalEnv,
    MAIL_FROM_EMAIL: optionalEmailEnv,
    MAIL_FROM_NAME: optionalEnv,
    MAIL_REPLY_TO: optionalEmailEnv,
    /**
     * Save a copy of each sent email in the sending mailbox's Sent folder over IMAP
     * (MARINA_IMAP_HOST, signed in as SMTP_USER). Defaults to on for Marina's SMTP server.
     */
    MAIL_SAVE_SENT: z.enum(['true', 'false']).optional(),

    /**
     * Social media figures. Both optional: without a key the platform's accounts stay on
     * manual entry and the page explains what to set up.
     * YOUTUBE_API_KEY: a Google Cloud API key with the YouTube Data API v3 enabled.
     * META_ACCESS_TOKEN: a long-lived Page or system-user token that can read the Facebook
     * Page and its linked Instagram business account.
     */
    YOUTUBE_API_KEY: optionalEnv,
    META_ACCESS_TOKEN: optionalEnv,

    /**
     * WhatsApp through SMESS (smess.io), from the company's linked WhatsApp number.
     * Optional: without SMESS_API_KEY the WhatsApp options explain what to set up.
     * SMESS_WEBHOOK_SECRET verifies SMESS's delivery reports (API Keys > Delivery Webhook).
     */
    SMESS_API_KEY: optionalEnv,
    SMESS_BASE_URL: z.string().trim().url().default('https://smess.io'),
    SMESS_WEBHOOK_SECRET: optionalEnv,

    /**
     * Staff sign-in with their Marina mailbox. Accounts whose email is on this domain sign in
     * with the mailbox password, checked over IMAP; other accounts keep their app password.
     * Empty = off, everyone uses app passwords.
     */
    MARINA_SIGN_IN_DOMAIN: optionalEnv,
    MARINA_IMAP_HOST: z.string().trim().default('imap.marinahost.app'),
    MARINA_IMAP_PORT: z.coerce.number().int().positive().max(65535).default(993),

    /** Shared secret the scheduler sends to run the daily jobs. Without it they can't be triggered. */
    CRON_SECRET: optionalEnv,
  })
  .transform((env) => ({
    ...env,
    // Accept URLs copied with an API path (e.g. ".../rest/v1/"); only the origin is used.
    SUPABASE_URL: new URL(env.SUPABASE_URL).origin,
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    websiteOrigins: env.WEBSITE_ORIGINS.split(',')
      .map((o) => o.trim().replace(/\/$/, ''))
      .filter(Boolean),
    jwtIssuer: `${new URL(env.SUPABASE_URL).origin}/auth/v1`,
    smtpSecure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : env.SMTP_PORT === 465,
  }));

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = envSchema.safeParse({
      ...process.env,
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY,
    });
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
      throw new Error(`Invalid server configuration:\n${problems.join('\n')}`);
    }
    cached = parsed.data;
  }
  return cached;
}
