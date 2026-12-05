-- WhatsApp as a second channel for Communication messages (sent through SMESS).
CREATE TYPE "MessageChannel" AS ENUM ('email', 'whatsapp');
ALTER TABLE "messages" ADD COLUMN "channel" "MessageChannel" NOT NULL DEFAULT 'email';
ALTER TABLE "message_recipients" ADD COLUMN "phone" TEXT;
ALTER TABLE "message_recipients" ADD COLUMN "providerRef" TEXT;
CREATE INDEX "message_recipients_providerRef_idx" ON "message_recipients"("providerRef");
