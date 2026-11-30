-- Disappearing messages. Additive; every conversation starts with the timer off and existing messages never expire.
-- Rollback: DROP INDEX "Message_expiresAt_idx"; ALTER TABLE "Message" DROP COLUMN "expiresAt"; ALTER TABLE "Conversation" DROP COLUMN "disappearAfterSeconds";
ALTER TABLE "Conversation" ADD COLUMN "disappearAfterSeconds" INTEGER;
ALTER TABLE "Message" ADD COLUMN "expiresAt" TIMESTAMP(3);
CREATE INDEX "Message_expiresAt_idx" ON "Message"("expiresAt");
