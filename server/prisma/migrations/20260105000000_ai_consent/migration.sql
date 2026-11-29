-- AI assistant consent. Additive; every existing user defaults to "no consent".
-- Rollback: ALTER TABLE "UserSettings" DROP COLUMN "aiConsent", DROP COLUMN "aiConsentAt";
ALTER TABLE "UserSettings" ADD COLUMN "aiConsent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "aiConsentAt" TIMESTAMP(3);
