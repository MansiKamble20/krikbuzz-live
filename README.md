# Krikbuzz Live

A real-time cricket match centre. The `demo` match is always live and produces a ball every 3 seconds.

## Run

```bash
npm install
cp .env.example .env        # set ADMIN_EMAILS to an email you will sign up with
npm test
npm run dev                 # http://localhost:3000
```

Sign up with the email in `ADMIN_EMAILS` to get the admin role. Admins see "Simulate 10 balls".

## Architecture

- `db.js` stores users, sessions, balls, predictions and chat in SQLite (WAL mode). Ball `seq` numbers are assigned inside a transaction, so each match's sequence is gapless and ordered.
- `cricket.js` is pure logic. The scoreboard, run rate, over totals, prediction buckets and scoring all live here, so every number traces to a stored ball.
- `engine.js` is the only path a ball takes. It stores the ball, broadcasts it, sends a fresh scoreboard, settles predictions when an over closes, emits an innings summary, and fires LLM commentary in the background.
- `simulator.js` drives the demo match. It loops forever and starts a new innings after 10 wickets or 120 legal balls.
- `hub.js` and `ws.js` fan out to each match's sockets. A socket that falls too far behind is dropped and reconnects.
- `ask.js` answers "Ask the match" from computed values only.
- `llm.js` provides commentary, moderation and a numeric guardrail.

## Contract

- `GET /api/health`
- `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`
- `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/scoreboard`
- `GET /api/matches/:id/balls?since=<seq>` returns `{ balls: [...] }`
- `WS /ws?matchId=<id>&since=<seq>`: a `hello` message, then replayed `ball` messages in order, then live `ball`, `scoreboard`, `commentary`, `scored`, `innings_end` and `chat` messages
- `GET|POST /api/matches/:id/predictions` (plus `/predictions/open`)
- `GET /api/matches/:id/leaderboard`
- `GET|POST /api/matches/:id/chat` (POST returns 429 when rate-limited and 422 when moderated)
- `POST /api/matches/:id/ask` returns `{ answer }`
- `POST /api/matches/:id/simulate` (admin only)

## Walkthrough answers

**How a reconnecting fan gets missed balls.** The client remembers the highest `seq` it rendered and reconnects with `since=<seq>`. The server reads `seq > since` and sends those balls in order before adding the socket to the room. Both steps run synchronously in one event-loop turn, so no live ball can slip between them. The client drops any duplicate `seq`. A `hello` message reports the server's `lastSeq`, so a client can detect a gap. The REST endpoint `/balls?since=` does the same job for clients without a socket.

**How the AI is stopped from inventing stats.** Three layers. First, every number comes from `cricket.js`, computed from stored rows. The model never produces statistics. Second, "Ask the match" maps questions to fixed intents over those computed values, and anything unrecognised gets a refusal, including predictions. Third, LLM commentary receives only one ball's fields, and its reply is rejected unless every number in it also appears in those fields. If the model is unavailable, the template commentary is used, so the feed never blocks.

**What breaks first at 100,000 fans.** In order: (1) Fan-out in one process. Each ball means about 100,000 socket writes from one Node process, which saturates the CPU and event loop. The fix is G1: publish each ball to Redis, and run several gateway instances that each fan out to their own sockets. (2) SQLite is a single writer, and the single process owns it. The fix is Postgres, with the simulator running as a single leader. (3) The scoreboard is recomputed from the innings rows on every ball. The fix is a running total that updates in O(1). (4) Replay of a long backlog is unbounded. The fix is a periodic snapshot plus replay of the tail. (5) Chat moderation makes one LLM call per message, so at scale it needs a queue or keyword-first filtering.

## Known limits

- Single instance only (G1 Redis pub/sub is not implemented).
- The simulator must run on one instance.
- Chat rate limiting is in memory.
- `/balls` has no pagination.
- Push notifications, PWA offline mode and voice are not implemented.
