-- Group conversations. Additive: every existing conversation becomes DIRECT, every participant MEMBER.
-- Rollback (loses group data): ALTER TABLE "ConversationParticipant" DROP COLUMN "role";
--   ALTER TABLE "Conversation" DROP COLUMN "type", DROP COLUMN "description", DROP COLUMN "imageUrl", DROP COLUMN "createdById";
--   DROP TYPE "GroupRole"; DROP TYPE "ConversationType";
--   (the GROUP_ADDED value of "NotificationType" cannot be removed without recreating the type)

-- CreateEnum
CREATE TYPE "ConversationType" AS ENUM ('DIRECT', 'GROUP');
CREATE TYPE "GroupRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'GROUP_ADDED';

-- AlterTable
ALTER TABLE "Conversation"
    ADD COLUMN "type" "ConversationType" NOT NULL DEFAULT 'DIRECT',
    ADD COLUMN "description" TEXT,
    ADD COLUMN "imageUrl" TEXT,
    ADD COLUMN "createdById" TEXT;

-- AlterTable
ALTER TABLE "ConversationParticipant" ADD COLUMN "role" "GroupRole" NOT NULL DEFAULT 'MEMBER';
