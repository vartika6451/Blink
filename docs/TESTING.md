# Testing

## Server unit tests
```
cd server && npm test
```
Uses Node's built-in runner (Node 20+, `--experimental-test-module-mocks`). No install needed beyond the app's dependencies.

| File | Covers |
|---|---|
| `validate.test.js` | Input validators, UUID check, profile image rules |
| `middleware.test.js` | Rate limiter, security headers, bot detection |
| `emotion.test.js` | All 12 moods reachable, fallback, recency weight, cloud classifier off by default |
| `messageFormat.test.js` | Idempotency key, emoji, cursors, reactions, serialization of deleted messages |
| `friendService.test.js` | Request/accept/cancel rules, auto-accept, blocks, direct-chat block rule |
| `notifications.test.js` | Preferences validation, preference-aware delivery, read/mark-all ownership |
| `aiPrompts.test.js` | Feature catalogue, consent rules, transcript sanitising, output parsing |
| `aiService.test.js` | No model call without consent, all-member consent, bots excluded, membership, injection containment, error mapping (Gemini replaced by a stub) |
| `groupRules.test.js`, `groupService.test.js` | Role matrix, friends-only adding, owner succession, last member deletes group, 404 for non-members and direct chats |
| `callRules.test.js`, `callService.test.js` | Signal validation, TURN credential scheme, state transitions, who can call whom, busy/offline handling, ring/cancel/reject/hangup, signal relay limits |
| `searchQuery.test.js`, `searchService.test.js` | Query interpretation (dates, time zones, sender, keywords, rejection of empty queries), membership scoping in the generated query, pagination |
| `sessionTokens.test.js`, `sessionService.test.js` | Token hashing, cookie format, rotation, replay detection and grace window, expiry, revocation scoping, session listing |
| `fileTypes.test.js`, `signing.test.js`, `clamav.test.js`, `attachmentService.test.js` | Magic-byte detection and rejected types, key/name sanitising, Range parsing, SigV4 against the AWS worked example, signed-link tampering and expiry, a fake clamd speaking INSTREAM, upload authorization and cleanup against a real temp directory |
| `privacy.test.js` | Defaults, validation, two-way read receipts, presence hiding, settings service |
| `messageActions.test.js` | Pin permissions and limit, private stars, all-or-nothing forwarding, visibility rules |
| `disappearing.test.js` | Allowed timers, expiry maths, the sweep deleting only expired messages and their files, per-conversation notification |
| `polls.test.js` | Poll validation, vote rules (single/multiple, withdraw, closed, deleted), membership, creator-only close |
| `stories.test.js` | Story input rules, 24h expiry, who can see a story and its media, feed ordering, view counting, author-only viewers and delete, expiry sweep |
| `messageService.test.js` | Idempotent create, concurrent duplicate, reply rules, edit/delete authorization, reactions, read |

`messageService.test.js` runs against a small in-memory stand-in for Prisma. It checks service logic, not SQL. 

## Not yet written (needs PostgreSQL, and Playwright from npm)
- Integration tests: REST endpoints, WebSocket auth and delivery, membership enforcement against a real database.
- Playwright end-to-end flows listed in the master prompt.
- Security regression tests (IDOR on every route).

## Manual verification checklist
See the list in the pull request description for Stage 2 and Stage 3.
