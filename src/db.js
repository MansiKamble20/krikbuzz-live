'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('fan', 'admin')),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS balls (
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq INTEGER NOT NULL,
  innings INTEGER NOT NULL,
  over INTEGER NOT NULL,
  ball_in_over INTEGER NOT NULL,
  legal INTEGER NOT NULL,
  batter TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs INTEGER NOT NULL,
  extras INTEGER NOT NULL,
  extra_type TEXT,
  wicket INTEGER NOT NULL,
  wicket_type TEXT,
  commentary TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_balls_innings ON balls(match_id, innings, seq);
CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  innings INTEGER NOT NULL,
  over INTEGER NOT NULL,
  bucket TEXT NOT NULL,
  score INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (match_id, user_id, innings, over)
);
CREATE INDEX IF NOT EXISTS idx_pred_over ON predictions(match_id, innings, over);
CREATE TABLE IF NOT EXISTS chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_match ON chat(match_id, id);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_match ON push_subs(match_id);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  // Version 1 sessions had no expiry column. Sessions are disposable, so that table is rebuilt.
  const cols = db.prepare('PRAGMA table_info(sessions)').all();
  if (cols.length && !cols.some((c) => c.name === 'expires_at')) db.exec('DROP TABLE sessions');
  db.exec(SCHEMA);
  return db;
}

function toBall(r) {
  return {
    type: 'ball',
    matchId: r.match_id,
    seq: r.seq,
    innings: r.innings,
    over: r.over,
    ballInOver: r.ball_in_over,
    legal: !!r.legal,
    batter: r.batter,
    bowler: r.bowler,
    runs: r.runs,
    extras: r.extras,
    extraType: r.extra_type,
    total: r.runs + r.extras,
    wicket: !!r.wicket,
    wicketType: r.wicket_type,
    commentary: r.commentary,
    ts: r.created_at,
  };
}

const toChat = (r) => ({ id: r.id, matchId: r.match_id, userId: r.user_id, name: r.name, text: r.text, ts: r.created_at });

function createStore(db) {
  const st = {
    insertUser: db.prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (@id, @email, @name, @password_hash, @role, @created_at)'),
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    insertSession: db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    sessionUser: db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    listMatches: db.prepare('SELECT * FROM matches ORDER BY created_at'),
    matchById: db.prepare('SELECT * FROM matches WHERE id = ?'),
    ensureMatch: db.prepare('INSERT OR IGNORE INTO matches (id, name, status, created_at) VALUES (?, ?, ?, ?)'),
    maxSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM balls WHERE match_id = ?'),
    insertBall: db.prepare(`INSERT INTO balls (match_id, seq, innings, over, ball_in_over, legal, batter, bowler, runs, extras, extra_type, wicket, wicket_type, commentary, created_at)
      VALUES (@match_id, @seq, @innings, @over, @ball_in_over, @legal, @batter, @bowler, @runs, @extras, @extra_type, @wicket, @wicket_type, @commentary, @created_at)`),
    ballBySeq: db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?'),
    ballsSince: db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq LIMIT ?'),
    allBalls: db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq'),
    inningsBalls: db.prepare('SELECT * FROM balls WHERE match_id = ? AND innings = ? ORDER BY seq'),
    overBalls: db.prepare('SELECT * FROM balls WHERE match_id = ? AND innings = ? AND over = ? ORDER BY seq'),
    lastBall: db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1'),
    maxInnings: db.prepare('SELECT COALESCE(MAX(innings), 0) AS m FROM balls WHERE match_id = ?'),
    setCommentary: db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?'),
    insertPrediction: db.prepare(`INSERT INTO predictions (match_id, user_id, innings, over, bucket, score, created_at)
      VALUES (@match_id, @user_id, @innings, @over, @bucket, NULL, @created_at)`),
    predictionFor: db.prepare('SELECT * FROM predictions WHERE match_id = ? AND user_id = ? AND innings = ? AND over = ?'),
    unscoredFor: db.prepare('SELECT * FROM predictions WHERE match_id = ? AND innings = ? AND over = ? AND score IS NULL'),
    setScore: db.prepare('UPDATE predictions SET score = ? WHERE id = ?'),
    leaderboard: db.prepare(`SELECT u.id AS user_id, u.name AS name,
        COALESCE(SUM(p.score), 0) AS points, COUNT(p.id) AS predictions,
        COALESCE(SUM(CASE WHEN p.score = 10 THEN 1 ELSE 0 END), 0) AS exact
      FROM predictions p JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      GROUP BY u.id ORDER BY points DESC, exact DESC, u.name`),
    insertChat: db.prepare('INSERT INTO chat (match_id, user_id, name, text, created_at) VALUES (?, ?, ?, ?, ?)'),
    chatRow: db.prepare('SELECT * FROM chat WHERE id = ?'),
    listChat: db.prepare('SELECT * FROM chat WHERE match_id = ? ORDER BY id DESC LIMIT ?'),
    pushUpsert: db.prepare(`INSERT INTO push_subs (endpoint, match_id, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET match_id = excluded.match_id, user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`),
    pushDelete: db.prepare('DELETE FROM push_subs WHERE endpoint = ?'),
    pushFor: db.prepare('SELECT endpoint, p256dh, auth FROM push_subs WHERE match_id = ?'),
  };

  return {
    db,
    createUser(u) { st.insertUser.run(u); return u; },
    userByEmail: (email) => st.userByEmail.get(email),
    // ttlMs may be negative in tests to create an already-expired session.
    createSession(userId, ttlMs = SESSION_TTL_MS) {
      const token = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      st.insertSession.run(token, userId, now, now + ttlMs);
      return token;
    },
    userByToken: (token) => st.sessionUser.get(token, Date.now()),
    deleteSession: (token) => st.deleteSession.run(token),
    purgeExpiredSessions: () => st.purgeSessions.run(Date.now()),

    listMatches: () => st.listMatches.all(),
    matchById: (id) => st.matchById.get(id),
    ensureMatch: (id, name) => st.ensureMatch.run(id, name, 'live', Date.now()),

    // Sequence numbers are assigned inside a transaction, so each match's seq is gapless and ordered.
    insertBall(matchId, b) {
      return db.transaction(() => {
        const seq = st.maxSeq.get(matchId).m + 1;
        st.insertBall.run({
          match_id: matchId, seq, innings: b.innings, over: b.over, ball_in_over: b.ballInOver,
          legal: b.legal ? 1 : 0, batter: b.batter, bowler: b.bowler, runs: b.runs, extras: b.extras,
          extra_type: b.extraType, wicket: b.wicket ? 1 : 0, wicket_type: b.wicketType,
          commentary: b.commentary, created_at: Date.now(),
        });
        return toBall(st.ballBySeq.get(matchId, seq));
      })();
    },
    ballsSince: (matchId, since, limit = 100000) => st.ballsSince.all(matchId, since, limit).map(toBall),
    allBalls: (matchId) => st.allBalls.all(matchId).map(toBall),
    inningsBalls: (matchId, innings) => st.inningsBalls.all(matchId, innings).map(toBall),
    overBalls: (matchId, innings, over) => st.overBalls.all(matchId, innings, over).map(toBall),
    lastBall: (matchId) => { const r = st.lastBall.get(matchId); return r ? toBall(r) : null; },
    maxInnings: (matchId) => st.maxInnings.get(matchId).m,
    setCommentary: (matchId, seq, text) => st.setCommentary.run(text, matchId, seq),

    insertPrediction({ matchId, userId, innings, over, bucket }) {
      st.insertPrediction.run({ match_id: matchId, user_id: userId, innings, over, bucket, created_at: Date.now() });
    },
    predictionFor: (matchId, userId, innings, over) => st.predictionFor.get(matchId, userId, innings, over),
    settlePredictions(matchId, innings, over, scoreOf) {
      return db.transaction(() => {
        const rows = st.unscoredFor.all(matchId, innings, over);
        for (const r of rows) st.setScore.run(scoreOf(r.bucket), r.id);
        return rows.length;
      })();
    },
    leaderboard: (matchId) => st.leaderboard.all(matchId).map((r) => ({
      userId: r.user_id, name: r.name, points: r.points, predictions: r.predictions, exact: r.exact,
    })),

    insertChat({ matchId, userId, name, text }) {
      const info = st.insertChat.run(matchId, userId, name, text, Date.now());
      return toChat(st.chatRow.get(info.lastInsertRowid));
    },
    listChat: (matchId, limit) => st.listChat.all(matchId, limit).reverse().map(toChat),

    pushUpsert: ({ endpoint, matchId, userId, p256dh, auth }) =>
      st.pushUpsert.run(endpoint, matchId, userId, p256dh, auth, Date.now()),
    pushDelete: (endpoint) => st.pushDelete.run(endpoint),
    pushFor: (matchId) => st.pushFor.all(matchId),
  };
}

function seed(store) {
  store.ensureMatch('demo', 'Mumbai Mavericks vs Chennai Chargers');
}

module.exports = { openDb, createStore, seed, toBall, SESSION_TTL_MS };
