'use strict';
const http = require('node:http');
const WebSocket = require('ws');
const { openDb, createStore, seed } = require('../src/db');
const { Hub } = require('../src/hub');
const { LocalBus } = require('../src/bus');
const { createEngine } = require('../src/engine');
const { Simulator } = require('../src/simulator');
const { createApp, SlidingWindow } = require('../src/app');
const { attachWebSocket } = require('../src/ws');
const { createLlm } = require('../src/llm');
const { Pusher } = require('../src/push');

function seeded(s) {
  let x = s;
  return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
}

async function boot(opts = {}) {
  const {
    dbFile = ':memory:',
    bus = new LocalBus(),
    sender = null,
    llm = createLlm({ apiKey: '' }),
    loginLimit = 10,
    rng = seeded(42),
    vapidPublicKey = 'TEST_VAPID_PUBLIC',
    isLeader = () => true,
  } = opts;
  const store = createStore(openDb(dbFile));
  seed(store);
  const hub = new Hub({ bus });
  const pusher = sender ? new Pusher({ store, sender }) : null;
  const engine = createEngine({ store, hub, llm, notifier: pusher });
  const simulator = new Simulator({ engine, store, matchId: 'demo', rng });
  const app = createApp({
    store, simulator, hub,
    adminEmails: ['admin@test.dev'],
    moderator: (text) => llm.moderate(text),
    pusher, vapidPublicKey, isLeader,
    chatLimiter: new SlidingWindow(5, 10_000),
    loginLimiter: new SlidingWindow(loginLimit, 900_000),
    signupLimiter: new SlidingWindow(1000, 3_600_000),
  });
  const server = http.createServer(app);
  const wss = attachWebSocket(server, { store, hub });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    wsBase: base.replace('http', 'ws'),
    store, hub, bus, engine, simulator, pusher,
    close: async () => {
      for (const c of wss.clients) c.terminate();
      wss.close();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
      await hub.close();
      store.db.close();
    },
  };
}

const withApp = (fn, opts) => async () => {
  const t = await boot(opts);
  try { await fn(t); } finally { await t.close(); }
};

async function call(base, method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function signup(t, email, name, password = 'password123') {
  const r = await call(t.base, 'POST', '/api/auth/signup', { body: { email, password, name } });
  if (r.status !== 201) throw new Error(`signup failed: ${JSON.stringify(r.body)}`);
  return { token: r.body.token, user: r.body.user };
}

function connect(wsBase, since = 0) {
  return new Promise((resolve, reject) => {
    const client = { ws: null, balls: [], recv: new Map(), hello: null, messages: [] };
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${since}`);
    client.ws = ws;
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      client.messages.push(m);
      if (m.type === 'hello') { client.hello = m; resolve(client); }
      if (m.type === 'ball') { client.balls.push(m); client.recv.set(m.seq, Date.now()); }
    });
    ws.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(10);
  }
  throw new Error('timed out waiting');
}

module.exports = { boot, withApp, call, signup, connect, sleep, waitFor, seeded };
