# Requirement map

Each row names the code that meets a requirement and the test that checks it. "Verified" means a
test ran and passed in this build. "Not verified here" means the code exists but was not run in
the way the judges will run it. Those rows must be checked on the deployed service.

| Area (points) | Requirement | Where | Test | Status |
|---|---|---|---|---|
| Auth and roles (10) | scrypt hashing, bearer sessions, expiry, logout | `src/auth.js`, `src/db.js`, `src/app.js` | `api.test.js` | Verified |
| | Roles read from the server, never from the client | `src/app.js` signup, `src/auth.js` | `api.test.js` | Verified |
| | Login and signup rate limits | `src/app.js` | `api.test.js` (429 after limit) | Verified |
| Live feed and data model (12) | Gapless sequence per match, assigned in a transaction | `src/db.js` `insertBall` | `api.test.js`, `simulator.test.js` | Verified |
| | Overs count legal balls only, run rate, wides and no-balls | `src/cricket.js` | `cricket.test.js`, `ask.test.js` | Verified |
| | Scorecard survives restart and handover between instances | `src/simulator.js` `restore` | `simulator.test.js`, live failover run | Verified |
| Realtime (20) | Every ball to every client, within 1 s, in order | `src/hub.js`, `src/bus.js`, `src/ws.js` | `realtime.test.js`, `test/load.js` | Verified locally |
| | Reconnect replays missed balls before live ones | `src/ws.js` | `realtime.test.js` | Verified |
| | Two instances over Redis pub/sub, one simulator leader | `src/bus.js`, `src/leader.js` | `cluster.test.js` (needs REDIS_URL), live two-process run | Verified locally |
| | 50 clients on the live link | `test/load.js` | run against the deployed URL | Not verified here: needs deployment |
| Predictions and leaderboard (15) | Locked when the over starts, one per over, exact scoring | `src/app.js` `openOver`, `src/engine.js` | `api.test.js`, `predictions.test.js` | Verified |
| Fan chat (10) | Realtime, 5 per 10 s, moderation with 422 | `src/app.js`, `src/llm.js` | `api.test.js`, `llm.test.js` | Verified with keyword moderation. LLM moderation tested with a mocked model |
| AI features (18) | Commentary from one ball only; rejected unless numbers and names are grounded | `src/llm.js`, `src/engine.js` | `llm.test.js` | Grounding verified. Live Groq output not verified: no key was available |
| | Ask the match computes from stored balls; refuses unknown names and predictions | `src/ask.js` | `ask.test.js` | Verified |
| | AI innings summary (G2) | `src/llm.js` `highlights` | `llm.test.js` | Grounding verified. Live output not verified |
| Engineering (15) | Contract tests, unit tests, CI, docs, commits | `test/contract.test.js`, `.github/workflows/ci.yml`, git history | 44 tests | Verified locally. CI not run on GitHub |
| Bonus (+30) | Wicket push notifications | `src/push.js`, `public/sw.js` | `push.test.js` (server side) | Server verified. Browser delivery not verified |
| | PWA with offline scorecard | `public/sw.js`, `public/manifest.webmanifest` | served and checked over HTTP | Offline behaviour not verified in a browser |
| | Voice "Ask the match" | `public/app.js` | none | Not verified: needs a browser with speech recognition |

## Known limits

- Tokens are kept in `localStorage`. An XSS bug would expose them. Serve over HTTPS and add a Content-Security-Policy before public use.
- Rate limiters are in memory per instance. With several instances, a user can exceed a limit by spreading requests across them. Move them to Redis for strict limits.
- `req.ip` is the socket address. Behind a proxy, set `trust proxy` deliberately so the real client address is used.
- SQLite is one file. Several instances on one host share it safely (WAL, busy timeout). Several hosts need Postgres.
- Commentary and moderation use the LLM only when `GROQ_API_KEY` is set. Without a key, the template commentary and the keyword list are used.
