BEGIN;

CREATE TYPE "BillingMethod" AS ENUM ('PREPAID', 'RECURRING');
CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('CREATED', 'PENDING', 'SUCCEEDED', 'FAILED');
CREATE TYPE "AccessGrantReason" AS ENUM ('PURCHASE', 'MANUAL', 'REFUND_REVERSAL');

CREATE TABLE "Plan" (
  "id" UUID NOT NULL, "code" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Plan_code_key" ON "Plan" ("code");

CREATE TABLE "PlanVersion" (
  "id" UUID NOT NULL, "planId" UUID NOT NULL,
  "version" INTEGER NOT NULL, "name" TEXT NOT NULL, "terms" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlanVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlanVersion_planId_version_key" ON "PlanVersion" ("planId", "version");
CREATE UNIQUE INDEX "PlanVersion_id_planId_key" ON "PlanVersion" ("id", "planId");
CREATE INDEX "PlanVersion_planId_createdAt_idx" ON "PlanVersion" ("planId", "createdAt");

CREATE TABLE "Offer" (
  "id" UUID NOT NULL, "planId" UUID NOT NULL,
  "planVersionId" UUID NOT NULL, "market" VARCHAR(2) NOT NULL,
  "currency" VARCHAR(3) NOT NULL, "amountMinor" INTEGER NOT NULL,
  "durationDays" INTEGER NOT NULL, "billingMethod" "BillingMethod" NOT NULL,
  "terms" JSONB NOT NULL, "publishedAt" TIMESTAMPTZ(3), "retiredAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Offer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Offer_planVersionId_market_billingMethod_key" ON "Offer" ("planVersionId", "market", "billingMethod");
CREATE INDEX "Offer_market_currency_publishedAt_retiredAt_idx" ON "Offer" ("market", "currency", "publishedAt", "retiredAt");
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_planVersionId_planId_fkey" FOREIGN KEY ("planVersionId", "planId") REFERENCES "PlanVersion"("id", "planId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlanVersion" ADD CONSTRAINT "PlanVersion_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PriceQuote" (
  "id" UUID NOT NULL, "accountId" UUID NOT NULL, "offerId" UUID NOT NULL,
  "amountMinor" INTEGER NOT NULL, "currency" VARCHAR(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PriceQuote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PriceQuote_accountId_createdAt_idx" ON "PriceQuote" ("accountId", "createdAt");
CREATE INDEX "PriceQuote_offerId_expiresAt_idx" ON "PriceQuote" ("offerId", "expiresAt");

CREATE TABLE "AgeDeclaration" (
  "id" UUID NOT NULL, "accountId" UUID NOT NULL,
  "copyVersion" TEXT NOT NULL, "declared" BOOLEAN NOT NULL DEFAULT true,
  "declaredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AgeDeclaration_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AgeDeclaration_accountId_declaredAt_idx" ON "AgeDeclaration" ("accountId", "declaredAt");

CREATE TABLE "Order" (
  "id" UUID NOT NULL, "accountId" UUID NOT NULL, "planId" UUID NOT NULL,
  "offerId" UUID NOT NULL, "quoteId" UUID NOT NULL, "ageDeclarationId" UUID NOT NULL,
  "requestKey" TEXT NOT NULL, "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
  "offerVersion" TEXT NOT NULL, "acceptedTerms" JSONB NOT NULL, "amountMinor" INTEGER NOT NULL,
  "currency" VARCHAR(3) NOT NULL, "durationDays" INTEGER NOT NULL, "billingMethod" "BillingMethod" NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL, "paidAt" TIMESTAMPTZ(3),
  CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Order_accountId_requestKey_key" ON "Order" ("accountId", "requestKey");
CREATE UNIQUE INDEX "Order_pending_account" ON "Order" ("accountId") WHERE "status" = 'PENDING';
CREATE INDEX "Order_accountId_createdAt_idx" ON "Order" ("accountId", "createdAt");
CREATE INDEX "Order_status_createdAt_idx" ON "Order" ("status", "createdAt");

CREATE TABLE "PaymentAttempt" (
  "id" UUID NOT NULL, "orderId" UUID NOT NULL, "attemptNumber" INTEGER NOT NULL,
  "provider" TEXT NOT NULL, "providerReference" TEXT, "amountMinor" INTEGER NOT NULL,
  "currency" VARCHAR(3) NOT NULL, "status" "PaymentAttemptStatus" NOT NULL DEFAULT 'CREATED',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  "completedAt" TIMESTAMPTZ(3), CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PaymentAttempt_providerReference_key" ON "PaymentAttempt" ("providerReference");
CREATE UNIQUE INDEX "PaymentAttempt_orderId_attemptNumber_key" ON "PaymentAttempt" ("orderId", "attemptNumber");
CREATE INDEX "PaymentAttempt_orderId_status_idx" ON "PaymentAttempt" ("orderId", "status");

CREATE TABLE "ProviderEvent" (
  "id" UUID NOT NULL, "provider" TEXT NOT NULL, "eventId" TEXT NOT NULL,
  "orderId" UUID, "paymentAttemptId" UUID, "payload" JSONB NOT NULL,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "processedAt" TIMESTAMPTZ(3),
  CONSTRAINT "ProviderEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderEvent_provider_eventId_key" ON "ProviderEvent" ("provider", "eventId");
CREATE INDEX "ProviderEvent_orderId_receivedAt_idx" ON "ProviderEvent" ("orderId", "receivedAt");

CREATE TABLE "Refund" (
  "id" UUID NOT NULL, "orderId" UUID NOT NULL, "paymentAttemptId" UUID,
  "provider" TEXT NOT NULL, "providerReference" TEXT, "amountMinor" INTEGER NOT NULL,
  "currency" VARCHAR(3) NOT NULL, "reason" TEXT, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Refund_providerReference_key" ON "Refund" ("providerReference");
CREATE INDEX "Refund_orderId_createdAt_idx" ON "Refund" ("orderId", "createdAt");

CREATE TABLE "AccessGrant" (
  "id" UUID NOT NULL, "accountId" UUID NOT NULL, "orderId" UUID,
  "startsAt" TIMESTAMPTZ(3) NOT NULL, "endsAt" TIMESTAMPTZ(3) NOT NULL,
  "reason" "AccessGrantReason" NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sourceKey" TEXT, CONSTRAINT "AccessGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccessGrant_orderId_key" ON "AccessGrant" ("orderId");
CREATE UNIQUE INDEX "AccessGrant_sourceKey_key" ON "AccessGrant" ("sourceKey");
CREATE INDEX "AccessGrant_accountId_startsAt_endsAt_idx" ON "AccessGrant" ("accountId", "startsAt", "endsAt");

CREATE TABLE "Subscription" (
  "id" UUID NOT NULL, "accountId" UUID NOT NULL, "orderId" UUID NOT NULL,
  "planVersionId" UUID NOT NULL, "acceptedTerms" JSONB NOT NULL, "status" TEXT NOT NULL,
  "startsAt" TIMESTAMPTZ(3) NOT NULL, "currentPeriodEndsAt" TIMESTAMPTZ(3) NOT NULL,
  "canceledAt" TIMESTAMPTZ(3), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Subscription_orderId_key" ON "Subscription" ("orderId");
CREATE INDEX "Subscription_accountId_status_idx" ON "Subscription" ("accountId", "status");
ALTER TABLE "PriceQuote" ADD CONSTRAINT "PriceQuote_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PriceQuote" ADD CONSTRAINT "PriceQuote_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgeDeclaration" ADD CONSTRAINT "AgeDeclaration_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "Offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "PriceQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Order" ADD CONSTRAINT "Order_ageDeclarationId_fkey" FOREIGN KEY ("ageDeclarationId") REFERENCES "AgeDeclaration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderEvent" ADD CONSTRAINT "ProviderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ProviderEvent" ADD CONSTRAINT "ProviderEvent_paymentAttemptId_fkey" FOREIGN KEY ("paymentAttemptId") REFERENCES "PaymentAttempt"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentAttemptId_fkey" FOREIGN KEY ("paymentAttemptId") REFERENCES "PaymentAttempt"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AccessGrant" ADD CONSTRAINT "AccessGrant_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccessGrant" ADD CONSTRAINT "AccessGrant_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Offer" ADD CHECK ("market" ~ '^[A-Z]{2}$' AND "currency" ~ '^[A-Z]{3}$' AND "amountMinor" >= 0 AND "durationDays" > 0);
ALTER TABLE "PriceQuote" ADD CHECK ("currency" ~ '^[A-Z]{3}$' AND "amountMinor" >= 0 AND "expiresAt" > "createdAt");
ALTER TABLE "Order" ADD CHECK ("currency" ~ '^[A-Z]{3}$' AND "amountMinor" >= 0 AND "durationDays" > 0);
ALTER TABLE "PaymentAttempt" ADD CHECK ("currency" ~ '^[A-Z]{3}$' AND "amountMinor" >= 0);
ALTER TABLE "Refund" ADD CHECK ("currency" ~ '^[A-Z]{3}$' AND "amountMinor" > 0);
ALTER TABLE "AccessGrant" ADD CHECK ("endsAt" > "startsAt");
ALTER TABLE "Subscription" ADD CHECK ("currentPeriodEndsAt" > "startsAt");

GRANT SELECT ON "Plan", "PlanVersion", "Offer" TO matka_app;
GRANT SELECT, INSERT ON "PriceQuote", "AgeDeclaration" TO matka_app;
GRANT SELECT, INSERT, UPDATE ("status", "updatedAt", "paidAt") ON "Order" TO matka_app;
GRANT SELECT, INSERT, UPDATE ("status", "providerReference", "updatedAt", "completedAt") ON "PaymentAttempt" TO matka_app;
GRANT SELECT, INSERT, UPDATE ("processedAt") ON "ProviderEvent" TO matka_app;
GRANT SELECT, INSERT ON "Refund", "AccessGrant" TO matka_app;
GRANT SELECT, INSERT, UPDATE ("status", "canceledAt") ON "Subscription" TO matka_app;
COMMIT;
