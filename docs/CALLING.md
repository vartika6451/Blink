# Audio and video calls

One-to-one calls between two online users in a direct chat. Media flows peer to peer (WebRTC). The server only authorizes calls and relays signalling over the existing WebSocket. **Not verified end to end in the development sandbox: no browser media or second network was available. Follow the checklist below.**

## What is and is not included
Included: audio and video calls, ringing, accept, reject, cancel, hang up, mute, camera on/off, screen sharing (video calls), microphone and camera selection, call duration, missed-call notification and history (`GET /api/calls/history`), one ICE restart after a network failure, a 15-second grace period if the signalling socket drops mid-call, clear permission and device errors.

Not included: group calls (they need a mesh or an SFU), call recording, calling an offline user (the caller is told the person is offline and the callee gets a "missed call" notification), push-style ringing when the browser is closed, running more than one backend instance (live call state is in memory; Redis is needed first).

Calls are refused for bots, group chats, blocked users, non-members, and when either person is already in a call.

## Configuration
| Variable (server) | Purpose |
|---|---|
| `STUN_URLS` | Comma-separated STUN URLs. Default `stun:stun.l.google.com:19302` |
| `TURN_URLS` | Comma-separated `turn:` / `turns:` URLs of your TURN server |
| `TURN_SECRET` | Shared secret with coturn (`static-auth-secret`). Never sent to browsers |

Without TURN, calls work only when a direct or STUN-assisted path exists. Many mobile networks and corporate firewalls need TURN. `GET /api/calls/ice-servers` reports `turnConfigured` honestly. When TURN is configured, each user gets credentials that expire after one hour (`<expiry>:<userId>` plus an HMAC), generated per request.

### Example coturn (`/etc/turnserver.conf`)
```
listening-port=3478
tls-listening-port=5349
use-auth-secret
static-auth-secret=<same value as TURN_SECRET>
realm=turn.example.com
cert=/etc/letsencrypt/live/turn.example.com/fullchain.pem
pkey=/etc/letsencrypt/live/turn.example.com/privkey.pem
no-cli
no-multicast-peers
# keep relays away from private networks
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
```
Open UDP/TCP 3478, TCP 5349 and the relay port range (default 49152-65535) on the TURN host. Browsers require HTTPS (or localhost) for camera and microphone access.

## Protocol (WebSocket)
Client to server: `CALL_INVITE {conversationId, callType}`, `CALL_ACCEPT/REJECT/CANCEL/END {callId}`, `CALL_SIGNAL {callId, signal}` where `signal` is an `offer`, `answer` (`sdp`) or `candidate`. The server validates the shape and size and drops unknown fields.
Server to client: `CALL_INCOMING`, `CALL_RINGING`, `CALL_ACCEPTED`, `CALL_HANDLED` (answered on another tab), `CALL_SIGNAL`, `CALL_ENDED {reason}`, `CALL_FAILED {message}`.
Limits: 10 invites per minute per user, 45 s ring timeout, signals only relayed while the call is active and only to the other participant.

## Manual verification checklist
1. Two accounts that are in a direct chat, in two different browsers (or one normal and one private window) on `localhost`. Call from A to B: B sees the dialog; accept. Check audio both ways, mute, camera toggle, hang up from each side.
2. Decline, cancel while ringing, and let it ring 45 s: B should get a "Missed call" notification in the cancel and timeout cases.
3. Call while B is on another page (Friends, Settings): B should still ring.
4. Call a user who is logged out: A sees "offline".
5. Deny the camera permission: a clear message appears and no call is placed.
6. During a call, turn off Wi-Fi for 5 s and back on: the call should show "Reconnecting..." and recover, or end with a message.
7. Two devices on different networks (phone on mobile data): this needs TURN. Confirm `turnConfigured: true` in the response of `/api/calls/ice-servers`.
