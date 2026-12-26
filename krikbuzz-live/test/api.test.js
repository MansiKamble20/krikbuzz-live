'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const WebSocket = require('ws');
const { openDb, createStore, seed } = require('../src/db');
const { Hub } = require('../src/hub');
const { createEngine } = require('../src/engine');
const { Simulator } = require('../src/simulator');
const { createApp, SlidingWindow } = require('../src/app');
const { attachWebSocket } = require('../src/ws');

function seeded(s) {
  let x = s;
  return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
}

async function boot() {
  const store = createStore(openDb(':memory:'));
  seed(store);
  const hub = new Hub();
  const llm = { enabled: () => false, commentary: async () => null };
  const engine = createEngine({ store, hub, llm });
  const simulator = new Simulator({ engine, store, matchId: 'demo', rng: seeded(42) });
  const moderator = async (text) => ({ blocked: /spam/i.test(text) });
  const app = createApp({
    store, simulator, hub, adminEmails: ['admin@test.dev'], moderator,
    chatLimiter: new SlidingWindow(5, 10_000),
  });
  const server = http.createServer(app);
  const wss = attachWebSocket(server, { store, hub });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, store, simulator,
    close: async () => {
      for (const c of wss.clients) c.terminate();
      wss.close();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
      store.db.close();
    },
  };
}

const withApp = (fn) => async () => {
  const t = await boot();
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

async function waitFor(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timed out waiting');
}

test('health contract', withApp(async (t) => {
  const r = await call(t.base, 'GET', '/api/health');
  assert.deepEqual(r.body, { status: 'ok' });
}));

test('signup, login, duplicate, roles and auth enforcement', withApp(async (t) => {
  const fan = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'fan@test.dev', password: 'password123', name: 'Fan' } });
  assert.equal(fan.status, 201);
  assert.equal(fan.body.user.role, 'fan');
  assert.ok(fan.body.token);

  const admin = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'admin@test.dev', password: 'password123', name: 'Admin' } });
  assert.equal(admin.body.user.role, 'admin');

  assert.equal((await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'fan@test.dev', password: 'password123', name: 'Dup' } })).status, 409);
  assert.equal((await call(t.base, 'POST', '/api/auth/login', { body: { email: 'fan@test.dev', password: 'wrong-pass' } })).status, 401);

  const login = await call(t.base, 'POST', '/api/auth/login', { body: { email: 'fan@test.dev', password: 'password123' } });
  assert.equal(login.status, 200);
  assert.ok(login.body.token);

  assert.equal((await call(t.base, 'POST', '/api/matches/demo/simulate', { token: fan.body.token, body: { balls: 1 } })).status, 403);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/simulate', { body: { balls: 1 } })).status, 401);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/simulate', { token: admin.body.token, body: { balls: 3 } })).status, 200);
}));

test('ball feed is sequenced and since= returns exactly the missed balls', withApp(async (t) => {
  t.simulator.play(15);
  const all = await call(t.base, 'GET', '/api/matches/demo/balls?since=0');
  assert.equal(all.body.balls.length, 15);
  all.body.balls.forEach((b, i) => assert.equal(b.seq, i + 1));

  const tail = await call(t.base, 'GET', '/api/matches/demo/balls?since=10');
  assert.deepEqual(tail.body.balls.map((b) => b.seq), [11, 12, 13, 14, 15]);
}));

test('predictions lock when the over starts and are not double-counted', withApp(async (t) => {
  const { body: { token } } = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'p@test.dev', password: 'password123', name: 'P' } });

  let open = await call(t.base, 'GET', '/api/matches/demo/predictions/open', { token });
  assert.deepEqual(open.body.open, { innings: 1, over: 1 });

  const first = await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: '6-10' } });
  assert.equal(first.status, 201);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: '0-5' } })).status, 409);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 2, bucket: 'huge' } })).status, 400);

  while (!t.store.lastBall('demo') || t.store.lastBall('demo').over < 2) {
  t.simulator.step();
}
  const locked = await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: '0-5' } });
  assert.equal(locked.status, 409);
  open = await call(t.base, 'GET', '/api/matches/demo/predictions/open', { token });
  assert.equal(open.body.open.over, 3);

  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 3, bucket: '11+' } })).status, 201);

  const lb = await call(t.base, 'GET', '/api/matches/demo/leaderboard');
  const row = lb.body.leaderboard.find((r) => r.name === 'P');
  assert.ok(row);
  assert.ok([0, 3, 10].includes(row.points));
}));

test('chat is rate limited and moderated', withApp(async (t) => {
  const { body: { token } } = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'c@test.dev', password: 'password123', name: 'C' } });
  for (let i = 0; i < 5; i++) {
    const r = await call(t.base, 'POST', '/api/matches/demo/chat', { token, body: { text: `hello ${i}` } });
    assert.equal(r.status, 201);
  }
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/chat', { token, body: { text: 'sixth' } })).status, 429);

  const { body: { token: t2 } } = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'd@test.dev', password: 'password123', name: 'D' } });
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/chat', { token: t2, body: { text: 'buy spam now' } })).status, 422);
}));

test('ask the match answers from data and refuses what it cannot know', withApp(async (t) => {
  t.simulator.play(30);
  const board = await call(t.base, 'GET', '/api/matches/demo/scoreboard');
  const sb = board.body.scoreboard;

  const top = await call(t.base, 'POST', '/api/matches/demo/ask', { body: { question: 'who is the top scorer?' } });
  assert.match(top.body.answer, /is the top scorer/);

  const rr = await call(t.base, 'POST', '/api/matches/demo/ask', { body: { question: 'what is the run rate?' } });
  assert.ok(rr.body.answer.includes(String(sb.runRate)));

  const future = await call(t.base, 'POST', '/api/matches/demo/ask', { body: { question: 'over 99 runs?' } });
  assert.match(future.body.answer, /has not been bowled/);

  const predict = await call(t.base, 'POST', '/api/matches/demo/ask', { body: { question: 'who will win?' } });
  assert.match(predict.body.answer, /can't predict/);

  const unknown = await call(t.base, 'POST', '/api/matches/demo/ask', { body: { question: 'what is the weather in Mumbai?' } });
  assert.match(unknown.body.answer, /can't answer/);
}));

test('websocket replays missed balls in order, then streams live balls', withApp(async (t) => {
  t.simulator.play(5);
  const ws = new WebSocket(`${t.base.replace('http', 'ws')}/ws?matchId=demo&since=3`);
  const msgs = [];
  ws.on('message', (d) => msgs.push(JSON.parse(d)));
  const balls = () => msgs.filter((m) => m.type === 'ball');

  await waitFor(() => balls().length === 2);
  assert.deepEqual(balls().map((b) => b.seq), [4, 5]);
  assert.equal(msgs[0].type, 'hello');

  t.simulator.step();
  await waitFor(() => balls().length === 3);
  assert.equal(balls()[2].seq, 6);
  ws.close();
}));
