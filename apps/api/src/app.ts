import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { Router } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { AppError } from './lib/errors';
import { logger } from './lib/logger';
import { authenticate, requirePasswordChanged } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error';
import { auditLogsRouter } from './modules/audit-logs';
import { authRouter } from './modules/auth';
import { branchesRouter } from './modules/branches';
import { clientsRouter } from './modules/clients';
import { proformasRouter } from './modules/proformas';
import { expensesRouter } from './modules/expenses';
import { tendersRouter } from './modules/tenders';
import { acceptanceLettersRouter } from './modules/acceptance-letters';
import { salesRouter } from './modules/sales';
import { notificationsRouter } from './modules/notifications';
import { jobsRouter } from './modules/jobs';
import { searchRouter } from './modules/search';
import { importsRouter } from './modules/imports';
import { reportsRouter } from './modules/reports';
import { attachmentsRouter } from './modules/attachments';
import { purchasesRouter } from './modules/purchases';
import { suppliersRouter } from './modules/suppliers';
import { waybillsRouter } from './modules/waybills';
import { paymentsRouter } from './modules/payments';
import { companyRouter } from './modules/company';
import { dashboardRouter } from './modules/dashboard';
import { meRouter } from './modules/me';
import { messagesRouter } from './modules/messages';
import { registrationsRouter } from './modules/registrations';
import { rolesRouter } from './modules/roles';
import { stockBalancesRouter } from './modules/stock-balances';
import { stockCategoriesRouter } from './modules/stock-categories';
import { stockItemsRouter } from './modules/stock-items';
import { usersRouter } from './modules/users';
import { websiteEnquiriesRouter, websiteRouter } from './modules/website';
import { socialRouter } from './modules/social';
import { leaveRouter } from './modules/leave';
import { transfersRouter } from './modules/transfers';
import { whatsappWebhookRouter } from './modules/whatsapp-webhook';
import { ledgerRouter } from './modules/ledger';
import { clientAppRouter } from './modules/client-app';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function createApp() {
  const config = env();
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );
  // The API serves JSON only, so a strict CSP and no framing are safe.
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"] } } }));
  // The dashboard may call everything. The public website may call only /api/v1/public,
  // and never with credentials.
  const publicPath = '/api/v1/public/';
  app.use(
    cors((req, callback) => {
      const origin = req.header('Origin');
      const isPublic = req.url.startsWith(publicPath);
      const allowed =
        !origin || config.corsOrigins.includes(origin) || (isPublic && config.websiteOrigins.includes(origin));
      callback(null, {
        origin: allowed,
        allowedHeaders: isPublic
          ? ['Content-Type', 'X-Request-Id']
          : ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
        exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Content-Disposition'],
        maxAge: 600,
      });
    }),
  );
  // Spreadsheet imports send up to 1,000 rows at once; the public website's requests are small.
  const largeJson = express.json({ limit: '5mb' });
  // The raw bytes are kept for webhooks that sign the body (WhatsApp delivery reports).
  const smallJson = express.json({
    limit: '32kb',
    verify: (req, _res, buf) => {
      (req as typeof req & { rawBody?: Buffer }).rawBody = buf;
    },
  });
  const appPath = '/api/v1/app/';
  app.use((req, res, next) =>
    (req.url.startsWith(publicPath) || req.url.startsWith(appPath) ? smallJson : largeJson)(req, res, next),
  );

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const api = Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: 600,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) =>
        next(new AppError('RATE_LIMITED', 'Too many requests. Wait a minute and try again.')),
    }),
  );
  // Public sign-in routes; everything after `authenticate` requires a valid session.
  api.use('/auth', authRouter);
  api.use('/jobs', jobsRouter);
  // The public website: catalogue and product requests, no session.
  api.use('/public/whatsapp', whatsappWebhookRouter);
  api.use('/public', websiteRouter);
  // The clients' mobile shop app: its own accounts and sessions, never a staff session.
  api.use('/app', clientAppRouter);
  api.use(authenticate);
  api.use('/me', meRouter);
  // Accounts still on the default password can reach nothing else until they choose their own.
  api.use(requirePasswordChanged);
  api.use('/website-enquiries', websiteEnquiriesRouter);
  api.use('/dashboard', dashboardRouter);
  api.use('/company', companyRouter);
  api.use('/branches', branchesRouter);
  api.use('/roles', rolesRouter);
  api.use('/users', usersRouter);
  api.use('/clients', clientsRouter);
  api.use('/proformas', proformasRouter);
  api.use('/expenses', expensesRouter);
  api.use('/tenders', tendersRouter);
  api.use('/acceptance-letters', acceptanceLettersRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/search', searchRouter);
  api.use('/imports', importsRouter);
  api.use('/reports', reportsRouter);
  api.use('/attachments', attachmentsRouter);
  api.use('/suppliers', suppliersRouter);
  api.use('/purchases', purchasesRouter);
  api.use('/sales', salesRouter);
  api.use('/waybills', waybillsRouter);
  api.use('/payments', paymentsRouter);
  api.use('/messages', messagesRouter);
  api.use('/social', socialRouter);
  api.use('/leave', leaveRouter);
  api.use('/registrations', registrationsRouter);
  api.use('/stock-categories', stockCategoriesRouter);
  api.use('/stock-items', stockItemsRouter);
  api.use('/stock-balances', stockBalancesRouter);
  api.use('/transfers', transfersRouter);
  api.use('/audit-logs', auditLogsRouter);
  api.use('/ledger', ledgerRouter);

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
