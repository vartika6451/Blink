-- Messaging core. Additive only: no column or table is dropped, no data is rewritten.
-- Existing ConversationParticipant rows receive lastReadAt = migration time, so existing
-- history starts as "read" instead of flooding users with unread counts.
--
-- Rollback (manual, destroys reactions and edit/delete/reply metadata created after this migration):
--   DROP TABLE "MessageReaction";
--   ALTER TABLE "Message" DROP CONSTRAINT "Message_replyToId_fkey";
--   DROP INDEX "Message_senderId_clientId_key", "Message_conversationId_createdAt_id_idx";
--   ALTER TABLE "Message" DROP COLUMN "clientId", DROP COLUMN "replyToId", DROP COLUMN "editedAt", DROP COLUMN "deletedAt";
--   DROP INDEX "ConversationParticipant_conversationId_idx";
--   ALTER TABLE "ConversationParticipant" DROP COLUMN "lastReadAt";
--   DROP INDEX "ScheduledMessage_isSent_scheduledAt_idx", "ScheduledMessage_senderId_conversationId_idx", "ScheduledCall_status_scheduledAt_idx";

-- AlterTable
ALTER TABLE "ConversationParticipant" ADD COLUMN "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Message"
    ADD COLUMN "clientId" TEXT,
    ADD COLUMN "replyToId" TEXT,
    ADD COLUMN "editedAt" TIMESTAMP(3),
    ADD COLUMN "deletedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "MessageReaction" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageReaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConversationParticipant_conversationId_idx" ON "ConversationParticipant"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "Message_senderId_clientId_key" ON "Message"("senderId", "clientId");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_id_idx" ON "Message"("conversationId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "MessageReaction_messageId_userId_emoji_key" ON "MessageReaction"("messageId", "userId", "emoji");

-- CreateIndex
CREATE INDEX "MessageReaction_messageId_idx" ON "MessageReaction"("messageId");

-- CreateIndex
CREATE INDEX "ScheduledMessage_isSent_scheduledAt_idx" ON "ScheduledMessage"("isSent", "scheduledAt");

-- CreateIndex
CREATE INDEX "ScheduledMessage_senderId_conversationId_idx" ON "ScheduledMessage"("senderId", "conversationId");

-- CreateIndex
CREATE INDEX "ScheduledCall_status_scheduledAt_idx" ON "ScheduledCall"("status", "scheduledAt");

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageReaction" ADD CONSTRAINT "MessageReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageReaction" ADD CONSTRAINT "MessageReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
