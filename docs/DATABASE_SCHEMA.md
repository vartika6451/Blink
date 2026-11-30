# Database schema

PostgreSQL via Prisma. Schema: `server/prisma/schema.prisma`. Migrations: `server/prisma/migrations/`.

## Migrations
| Migration | Purpose |
|---|---|
| `20260101000000_baseline` | The schema before Blink 2.0. |
| `20260102000000_messaging_core` | Additive: `Message.clientId/replyToId/editedAt/deletedAt`, `ConversationParticipant.lastReadAt`, `MessageReaction`, indexes. Rollback SQL is in the file header. |

Both files were written by hand to match what Prisma generates; **they have not been executed**. Before relying on them run `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <scratch db>` and confirm it reports no difference.

### Fresh database
```
cd server && npx prisma migrate deploy
```
### Existing database (created earlier with `db push`)
```
cd server
npx prisma migrate resolve --applied 20260101000000_baseline   # records the baseline without running it
npx prisma migrate deploy                                       # applies messaging_core
```
Back up first (`pg_dump`). `messaging_core` only adds columns, tables and indexes; existing participants get `lastReadAt` = migration time so old history starts as read.

Do not use `prisma db push` against production.

| `20260103000000_friends_blocks` | Additive: `FriendRequest`, `Friendship` (ordered pair, CHECK constraint), `UserBlock`. The CHECK constraints are not modelled in Prisma, so `migrate diff` will not mention them. |
| `20260104000000_notifications` | Additive: `Notification`, `UserSettings` (notification preferences as JSON). |
| `20260105000000_ai_consent` | Additive: `UserSettings.aiConsent` (default false) and `aiConsentAt`. |
| `20260106000000_groups` | Additive: `ConversationType`, `GroupRole`, `Conversation.type/description/imageUrl/createdById`, `ConversationParticipant.role`, `NotificationType.GROUP_ADDED`. Existing rows become DIRECT / MEMBER. |
| `20260107000000_calls` | Additive: `Call`, `CallType`, `CallStatus`, `NotificationType.MISSED_CALL`. |
| `20260108000000_sessions` | Additive: `Session`. **After deploying this, every existing login stops working once and users sign in again.** |
| `20260109000000_attachments` | Additive: `Attachment`, `AttachmentKind`. |
| `20260110000000_privacy_settings` | Additive: `UserSettings.readReceipts/showOnline/searchable` (default true). |
| `20260111000000_message_actions` | Additive: `MessagePin`, `MessageBookmark`, `Message.forwarded`. |
| `20260112000000_disappearing_messages` | Additive: `Conversation.disappearAfterSeconds`, `Message.expiresAt` (indexed). |
| `20260113000000_polls` | Additive: `Poll`, `PollOption`, `PollVote`. |
| `20260114000000_stories` | Additive: `Story`, `StoryView`, `StoryAudience`, `StoryAudienceType`. |

## Tables
`User`, `Conversation`, `ConversationParticipant` (unique `userId+conversationId`, `lastReadAt`), `Message` (unique `senderId+clientId`, index `conversationId, createdAt, id`), `MessageReaction` (unique `messageId+userId+emoji`), `ScheduledMessage`, `ScheduledCall`. All foreign keys cascade on delete except `Message.replyToId`, which is set to null.

## Queries
- History: keyset pagination on `(createdAt, id)` using the composite index.
- Unread: one grouped query joining `Message` and `ConversationParticipant` on `lastReadAt`.
