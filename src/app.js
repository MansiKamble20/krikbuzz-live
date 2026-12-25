'use strict';
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { hashPassword, verifyPassword, createAuth } = require('./auth');
const { answerQuestion } = require('./ask');
const { scoreboard, BUCKETS } = require('./cricket');

// Sliding-window rate limiter, in memory. Scale-out would move this to Redis.
class SlidingWindow {
  constructor(max, windowMs) {
    this.max = max;
    this.windowMs = windowMs;
    this.hits = new Map();
  }
  allow(key, now = Date.now()) {
    const recent = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    const ok = recent.length < this.max;
    if (ok) recent.push(now);
    this.hits.set(key, recent);
    return ok;
  }
}

const isEmail = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isText = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max;
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

// The over fans may predict right now: the first over not yet bowled in the live innings.
// It becomes locked the moment its first ball is stored.
function openOver(store, matchId) {
  const last = store.lastBall(matchId);
  if (!last) return { innings: 1, over: 1 };
  if (scoreboard(store.inningsBalls(matchId, last.innings)).complete) {
    return { innings: last.innings + 1, over: 1 };
  }
  return { innings: last.innings, over: last.over + 1 };
}

function createApp({ store, simulator, hub, adminEmails = [], moderator, chatLimiter }) {
  const admins = new Set(adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const limiter = chatLimiter || new SlidingWindow(5, 10_000);
  const { requireAuth, requireAdmin } = createAuth(store);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  const findMatch = (req, res) => {
    const m = store.matchById(req.params.id);
    if (!m) res.status(404).json({ error: 'match not found' });
    return m;
  };
  const boardOf = (matchId) => {
    const last = store.lastBall(matchId);
    return last ? scoreboard(store.inningsBalls(matchId, last.innings)) : null;
  };

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

  // ---- auth ----
  app.post('/api/auth/signup', async (req, res, next) => {
    try {
      const { email, password, name } = req.body || {};
      if (!isEmail(email)) return res.status(400).json({ error: 'valid email required' });
      if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
        return res.status(400).json({ error: 'password must be 8-200 characters' });
      }
      if (!isText(name, 60)) return res.status(400).json({ error: 'name required (max 60 characters)' });
      const normalized = email.trim().toLowerCase();
      if (store.userByEmail(normalized)) return res.status(409).json({ error: 'email already registered' });
      const user = store.createUser({
        id: crypto.randomUUID(),
        email: normalized,
        name: name.trim(),
        password_hash: await hashPassword(password),
        role: admins.has(normalized) ? 'admin' : 'fan', // the role is never taken from the client
        created_at: Date.now(),
      });
      res.status(201).json({ token: store.createSession(user.id), user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const user = email ? store.userByEmail(email) : null;
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        return res.status(401).json({ error: 'invalid email or password' });
      }
      res.json({ token: store.createSession(user.id), user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

  // ---- matches ----
  app.get('/api/matches', (req, res) => {
    const matches = store.listMatches().map((m) => ({
      id: m.id, name: m.name, status: m.status, scoreboard: boardOf(m.id),
    }));
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    res.json({ match: { id: m.id, name: m.name, status: m.status }, scoreboard: boardOf(m.id) });
  });

  app.get('/api/matches/:id/scoreboard', (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    res.json({ scoreboard: boardOf(m.id) });
  });

  // Every ball after `since`, in order. Clients use this to catch up after a dropped connection.
  app.get('/api/matches/:id/balls', (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    const since = req.query.since === undefined ? 0 : Number(req.query.since);
    if (!Number.isInteger(since) || since < 0) return res.status(400).json({ error: 'since must be a non-negative integer' });
    res.json({ balls: store.ballsSince(m.id, since) });
  });

  // ---- predictions ----
  app.get('/api/matches/:id/predictions/open', requireAuth, (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    const open = openOver(store, m.id);
    const mine = store.predictionFor(m.id, req.user.id, open.innings, open.over);
    res.json({ open, mine: mine ? { bucket: mine.bucket, score: mine.score } : null });
  });

  app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    const { innings, over, bucket } = req.body || {};
    if (!Number.isInteger(innings) || !Number.isInteger(over)) {
      return res.status(400).json({ error: 'innings and over must be integers' });
    }
    if (!BUCKETS.includes(bucket)) return res.status(400).json({ error: 'bucket must be 0-5, 6-10 or 11+' });
    const open = openOver(store, m.id);
    if (innings !== open.innings || over !== open.over) {
      return res.status(409).json({ error: 'this over is locked or not open for predictions', open });
    }
    if (store.predictionFor(m.id, req.user.id, innings, over)) {
      return res.status(409).json({ error: 'you already predicted this over' });
    }
    store.insertPrediction({ matchId: m.id, userId: req.user.id, innings, over, bucket });
    res.status(201).json({ prediction: { innings, over, bucket } });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    res.json({ leaderboard: store.leaderboard(m.id) });
  });

  // ---- chat ----
  app.get('/api/matches/:id/chat', (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    res.json({ messages: store.listChat(m.id, limit) });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req, res, next) => {
    try {
      const m = findMatch(req, res);
      if (!m) return;
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 280) return res.status(400).json({ error: 'text must be 1-280 characters' });
      if (!limiter.allow(req.user.id)) {
        return res.status(429).json({ error: 'slow down: 5 messages per 10 seconds' });
      }
      const verdict = await moderator(text);
      if (verdict.blocked) return res.status(422).json({ error: 'message blocked by moderation' });
      const message = store.insertChat({ matchId: m.id, userId: req.user.id, name: req.user.name, text });
      hub.broadcast(m.id, { type: 'chat', ...message });
      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  // ---- ask the match ----
  app.post('/api/matches/:id/ask', (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    const question = req.body?.question;
    if (!isText(question, 280)) return res.status(400).json({ error: 'question must be 1-280 characters' });
    res.json({ answer: answerQuestion(question, store.allBalls(m.id)) });
  });

  // ---- admin ----
  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
    const m = findMatch(req, res);
    if (!m) return;
    if (m.id !== simulator.matchId) return res.status(400).json({ error: 'only the demo match is simulated' });
    const count = req.body?.balls === undefined ? 1 : req.body.balls;
    if (!Number.isInteger(count) || count < 1 || count > 200) {
      return res.status(400).json({ error: 'balls must be an integer from 1 to 200' });
    }
    const last = simulator.play(count);
    res.json({ played: count, lastSeq: last.seq });
  });

  // ---- static client and error handling ----
  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
      return res.status(400).json({ error: 'invalid request body' });
    }
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'already exists' });
    console.error(err);
    res.status(500).json({ error: 'server error' });
  });

  return app;
}

module.exports = { createApp, SlidingWindow, openOver };
