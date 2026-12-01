CREATE TABLE "website_enquiries" (
    "id" UUID NOT NULL,
    "submission_key" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "organisation" TEXT,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "topic" TEXT NOT NULL,
    "subject" TEXT,
    "message" TEXT NOT NULL,
    "assigned_to_id" UUID,
    "assigned_to" TEXT,
    "handled_at" TIMESTAMP(3),
    "handled_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "website_enquiries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "website_enquiries_submission_key_key" ON "website_enquiries"("submission_key");
CREATE INDEX "website_enquiries_handled_at_created_at_idx" ON "website_enquiries"("handled_at", "created_at");
ALTER TABLE "website_enquiries" ENABLE ROW LEVEL SECURITY;
