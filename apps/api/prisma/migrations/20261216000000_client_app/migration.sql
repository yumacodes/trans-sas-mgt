-- Client mobile app: client accounts (separate from staff), sign-in codes, sessions,
-- and the link from an order (a proforma) to the account that placed it.

CREATE TABLE "app_accounts" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "appleSub" TEXT,
    "appleRefreshToken" TEXT,
    "fullName" TEXT,
    "organisation" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "taxId" TEXT,
    "clientId" UUID,
    "lastSeenAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "app_accounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "app_accounts_email_lower" CHECK ("email" = lower("email"))
);
CREATE UNIQUE INDEX "app_accounts_email_key" ON "app_accounts"("email");
CREATE UNIQUE INDEX "app_accounts_appleSub_key" ON "app_accounts"("appleSub");
CREATE INDEX "app_accounts_clientId_idx" ON "app_accounts"("clientId");
ALTER TABLE "app_accounts" ADD CONSTRAINT "app_accounts_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "app_sessions" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "device" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "app_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "app_sessions_tokenHash_key" ON "app_sessions"("tokenHash");
CREATE INDEX "app_sessions_accountId_idx" ON "app_sessions"("accountId");
ALTER TABLE "app_sessions" ADD CONSTRAINT "app_sessions_accountId_fkey"
    FOREIGN KEY ("accountId") REFERENCES "app_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "app_login_codes" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "usedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "app_login_codes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "app_login_codes_email_createdAt_idx" ON "app_login_codes"("email", "createdAt");

ALTER TABLE "proformas" ADD COLUMN "appAccountId" UUID;
-- What the client chose in the app: delivery, payment method, their reference and note.
ALTER TABLE "proformas" ADD COLUMN "appOrder" JSONB;
CREATE INDEX "proformas_appAccountId_idx" ON "proformas"("appAccountId");
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_appAccountId_fkey"
    FOREIGN KEY ("appAccountId") REFERENCES "app_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
