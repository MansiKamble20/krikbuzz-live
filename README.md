# Krikbuzz Live

A real-time cricket match centre. The `demo` match is always live and produces a ball every 3 seconds.

## Run

```bash
npm install
cp .env.example .env          # set ADMIN_EMAILS to an email you will sign up with
npm test                      # 44 tests; the two-instance Redis test runs when REDIS_URL is set
npm run dev                   # http://localhost:3000
```

Sign up with the email in `ADMIN_EMAILS` to get the admin role. Admins see "Simulate 10 balls".

To test realtime on a live link once deployed: `node test/load.js https://your-host 50 60`.

To run two instances: start Redis, set `REDIS_URL` on both, and point them at the same `DB_FILE`.
Only one instance drives the match at a time. If it dies, the other takes over after the lock TTL (6 s).

## Layout

- `src/db.js` SQLite storage (WAL). Ball `seq` is assigned inside a transaction, so it is gapless.
- `src/cricket.js` pure scoring and scorecard logic. Every number traces to a stored ball.
- `src/engine.js` the only path a ball takes: store, broadcast, scoreboard, settle predictions, wicket push, innings summary, background commentary.
- `src/simulator.js` drives the demo match. Its state is rebuilt from stored balls, so a new instance resumes mid-innings.
- `src/bus.js`, `src/hub.js`, `src/ws.js` fan-out. `LocalBus` for one instance, `RedisBus` for several.
- `src/leader.js` simulator leader lock (`LocalLock` or `RedisLock`).
- `src/llm.js` commentary, innings summary and moderation, each validated against the facts it was given.
- `src/ask.js` "Ask the match", answered only from computed values. Unknown names and predictions are refused.
- `src/push.js` VAPID keys and wicket notifications.
- `public/` the mobile-first client, the service worker (offline scorecard and push), the manifest and the icon.

See `docs/SCORECARD.md` for the requirement-to-test map and the list of things not yet verified.

## Contract

- `GET /api/health`
- `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/scoreboard`
- `GET /api/matches/:id/balls?since=<seq>&limit=<n>` returns `{ balls, nextSince, hasMore }`
- `WS /ws?matchId=<id>&since=<seq>`: a `hello`, then replayed `ball` messages in order, then live `ball`, `scoreboard`, `commentary`, `scored`, `innings_end`, `innings_summary` and `chat`
- `GET|POST /api/matches/:id/predictions` (plus `/predictions/open`), `GET /api/matches/:id/leaderboard`
- `GET|POST /api/matches/:id/chat` (429 when rate limited, 422 when moderated)
- `POST /api/matches/:id/ask` returns `{ answer }`
- `POST /api/matches/:id/simulate` (admin only)
- `GET /api/push/key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`

## Walkthrough answers

**How a reconnecting fan gets missed balls.** The client keeps the highest `seq` it has shown and reconnects with `since=<seq>`. The server reads every ball after `seq` in pages of 500, sends them in order, and only then joins the socket to the live room. Reading and joining run in one synchronous block, so no live ball can slip in between. The client also checks each incoming `seq`: a gap closes the socket and reconnects, so the server refills the gap before anything live arrives.

**How the AI is stopped from inventing stats.** Four layers. First, every figure comes from `cricket.js`, computed from stored rows. Second, "Ask the match" answers from fixed intents over those figures, refuses predictions, and refuses any capitalised name that does not appear in the match. Third, model commentary sees one ball's fields and is rejected unless every number and every name in it appears in those fields. Fourth, the innings summary is rewritten by the model only if every line passes the same check; otherwise the deterministic highlights are shown.

**What breaks first at 100,000 fans.** In order. (1) Fan-out CPU: each ball is written to every socket by one process. The fix is several gateway instances on Redis, which is now implemented and tested with two; the next step is more instances behind a load balancer. (2) SQLite is one file. It is fine for several instances on one host, but several hosts need Postgres. (3) Rate limiters are per instance, so they need Redis to hold their limits across instances. (4) Per-ball scoreboard recomputation grows with innings length; a running total would make it constant time. (5) Chat moderation calls the model once per message; at scale it needs a queue, with keyword checks first.

## Known limits

See the bottom of `docs/SCORECARD.md`. The main ones are tokens in `localStorage`, in-memory rate limits per instance, and features that need a browser to verify (voice, offline mode, push delivery).
