'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withApp, boot, call, signup, connect, waitFor } = require('./helpers');
const { scoreFor, bucketOf } = require('../src/cricket');
const { SESSION_TTL_MS } = require('../src/db');

test('signup, login, duplicates, roles, and auth enforcement', withApp(async (t) => {
  const fan = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'fan@test.dev', password: 'password123', name: 'Fan' } });
  assert.equal(fan.status, 201);
  assert.equal(fan.body.user.role, 'fan');

  const admin = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'admin@test.dev', password: 'password123', name: 'Admin' } });
  assert.equal(admin.body.user.role, 'admin');

  assert.equal((await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'fan@test.dev', password: 'password123', name: 'Dup' } })).status, 409);
  assert.equal((await call(t.base, 'POST', '/api/auth/login', { body: { email: 'fan@test.dev', password: 'wrong-pass' } })).status, 401);
  assert.equal((await call(t.base, 'POST', '/api/auth/login', { body: { email: 'fan@test.dev', password: 'password123' } })).status, 200);

  assert.equal((await call(t.base, 'POST', '/api/matches/demo/simulate', { token: fan.body.token, body: { balls: 1 } })).status, 403);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/simulate', { body: { balls: 1 } })).status, 401);
  const sim = await call(t.base, 'POST', '/api/matches/demo/simulate', { token: admin.body.token, body: { balls: 3 } });
  assert.equal(sim.status, 200);
  assert.equal(sim.body.lastSeq, 3);
}));

test('logout revokes the token; expired sessions are rejected', withApp(async (t) => {
  const { token, user } = await signup(t, 'out@test.dev', 'Out');
  assert.equal((await call(t.base, 'GET', '/api/auth/me', { token })).status, 200);
  assert.equal((await call(t.base, 'POST', '/api/auth/logout', { token })).status, 200);
  assert.equal((await call(t.base, 'GET', '/api/auth/me', { token })).status, 401);

  const expired = t.store.createSession(user.id, -1000);
  assert.equal((await call(t.base, 'GET', '/api/auth/me', { token: expired })).status, 401);
  assert.ok(SESSION_TTL_MS > 0);
}));

test('login is rate limited per address and email', withApp(async (t) => {
  await signup(t, 'brute@test.dev', 'Brute');
  for (let i = 0; i < 3; i++) {
    assert.equal((await call(t.base, 'POST', '/api/auth/login', { body: { email: 'brute@test.dev', password: 'wrong-pass' } })).status, 401);
  }
  // The fourth attempt is refused even with the right password.
  assert.equal((await call(t.base, 'POST', '/api/auth/login', { body: { email: 'brute@test.dev', password: 'password123' } })).status, 429);
}, { loginLimit: 3 }));

test('balls endpoint pages with since, limit and nextSince', withApp(async (t) => {
  t.simulator.play(15);
  const first = await call(t.base, 'GET', '/api/matches/demo/balls?since=0&limit=5');
  assert.deepEqual(first.body.balls.map((b) => b.seq), [1, 2, 3, 4, 5]);
  assert.equal(first.body.nextSince, 5);
  assert.equal(first.body.hasMore, true);

  const rest = await call(t.base, 'GET', '/api/matches/demo/balls?since=5&limit=1000');
  assert.deepEqual(rest.body.balls.map((b) => b.seq), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.equal(rest.body.hasMore, false);

  assert.equal((await call(t.base, 'GET', '/api/matches/demo/balls?since=-1')).status, 400);
  assert.equal((await call(t.base, 'GET', '/api/matches/demo/balls?since=0&limit=5000')).status, 400);
}));

test('predictions: one per over, locked when the over starts, scored exactly after the over', withApp(async (t) => {
  const { token } = await signup(t, 'pred@test.dev', 'Predictor');
  const open0 = await call(t.base, 'GET', '/api/matches/demo/predictions/open', { token });
  assert.deepEqual(open0.body.open, { innings: 1, over: 1 });

  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: '6-10' } })).status, 201);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: '0-5' } })).status, 409);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 2, bucket: '11+' } })).status, 409);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: 'huge' } })).status, 400);

  while (!t.store.lastBall('demo') || t.store.lastBall('demo').over < 2) t.simulator.step();

  assert.equal((await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: '0-5' } })).status, 409);
  const open = await call(t.base, 'GET', '/api/matches/demo/predictions/open', { token });
  assert.equal(open.body.open.over, 3);

  const runs = t.store.overBalls('demo', 1, 1).reduce((n, b) => n + b.total, 0);
  const lb = await call(t.base, 'GET', '/api/matches/demo/leaderboard');
  const row = lb.body.leaderboard.find((r) => r.name === 'Predictor');
  assert.equal(row.points, scoreFor('6-10', bucketOf(runs)));
}));

test('chat: realtime to WebSocket clients, rate limited, moderated, validated', withApp(async (t) => {
  const { token } = await signup(t, 'chat@test.dev', 'Chatter');
  const client = await connect(t.wsBase, 0);
  const first = await call(t.base, 'POST', '/api/matches/demo/chat', { token, body: { text: 'hello all' } });
  assert.equal(first.status, 201);
  await waitFor(() => client.messages.some((m) => m.type === 'chat' && m.text === 'hello all'));

  for (let i = 0; i < 4; i++) {
    assert.equal((await call(t.base, 'POST', '/api/matches/demo/chat', { token, body: { text: `msg ${i}` } })).status, 201);
  }
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/chat', { token, body: { text: 'sixth' } })).status, 429);

  const other = await signup(t, 'mod@test.dev', 'Mod');
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/chat', { token: other.token, body: { text: 'you are a moron' } })).status, 422);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/chat', { token: other.token, body: { text: '   ' } })).status, 400);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/chat', { body: { text: 'hi' } })).status, 401);
  client.ws.close();
}));

test('push: key, subscribe, unsubscribe and validation', withApp(async (t) => {
  const { token } = await signup(t, 'push@test.dev', 'Pusher');
  assert.equal((await call(t.base, 'GET', '/api/push/key')).body.publicKey, 'TEST_VAPID_PUBLIC');
  const sub = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p256dhkey', auth: 'authkey' } };
  assert.equal((await call(t.base, 'POST', '/api/push/subscribe', { body: sub })).status, 401);
  assert.equal((await call(t.base, 'POST', '/api/push/subscribe', { token, body: { ...sub, endpoint: 'http://insecure' } })).status, 400);
  assert.equal((await call(t.base, 'POST', '/api/push/subscribe', { token, body: sub })).status, 201);
  assert.equal(t.store.pushFor('demo').length, 1);
  assert.equal((await call(t.base, 'POST', '/api/push/unsubscribe', { token, body: { endpoint: sub.endpoint } })).status, 200);
  assert.equal(t.store.pushFor('demo').length, 0);
}));

test('push key endpoint returns 503 when push is not configured', withApp(async (t) => {
  assert.equal((await call(t.base, 'GET', '/api/push/key')).status, 503);
}, { vapidPublicKey: null }));
