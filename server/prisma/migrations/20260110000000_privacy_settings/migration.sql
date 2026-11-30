-- Privacy settings. Additive; defaults keep today's behaviour for everyone.
-- Rollback: ALTER TABLE "UserSettings" DROP COLUMN "readReceipts", DROP COLUMN "showOnline", DROP COLUMN "searchable";
ALTER TABLE "UserSettings"
    ADD COLUMN "readReceipts" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "showOnline" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "searchable" BOOLEAN NOT NULL DEFAULT true;
