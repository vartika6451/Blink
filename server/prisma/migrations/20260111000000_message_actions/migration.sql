-- Pinned messages, starred messages, forwarded flag. Additive.
-- Rollback: DROP TABLE "MessagePin", "MessageBookmark"; ALTER TABLE "Message" DROP COLUMN "forwarded";

ALTER TABLE "Message" ADD COLUMN "forwarded" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "MessageBookmark" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MessageBookmark_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MessagePin" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "pinnedById" TEXT NOT NULL,
    "pinnedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MessagePin_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MessageBookmark_userId_messageId_key" ON "MessageBookmark"("userId", "messageId");
CREATE INDEX "MessageBookmark_userId_createdAt_id_idx" ON "MessageBookmark"("userId", "createdAt", "id");
CREATE UNIQUE INDEX "MessagePin_messageId_key" ON "MessagePin"("messageId");
CREATE INDEX "MessagePin_conversationId_pinnedAt_idx" ON "MessagePin"("conversationId", "pinnedAt");

ALTER TABLE "MessageBookmark" ADD CONSTRAINT "MessageBookmark_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MessageBookmark" ADD CONSTRAINT "MessageBookmark_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MessagePin" ADD CONSTRAINT "MessagePin_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MessagePin" ADD CONSTRAINT "MessagePin_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MessagePin" ADD CONSTRAINT "MessagePin_pinnedById_fkey" FOREIGN KEY ("pinnedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
