'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withApp, call, connect, waitFor, signup } = require('./helpers');

test('contract: required endpoints return the documented shapes', withApp(async (t) => {
  assert.deepEqual((await call(t.base, 'GET', '/api/health')).body, { status: 'ok' });

  const s = await call(t.base, 'POST', '/api/auth/signup', { body: { email: 'shape@test.dev', password: 'password123', name: 'Shape' } });
  assert.equal(s.status, 201);
  assert.equal(typeof s.body.token, 'string');
  assert.deepEqual(Object.keys(s.body.user).sort(), ['email', 'id', 'name', 'role']);

  const l = await call(t.base, 'POST', '/api/auth/login', { body: { email: 'shape@test.dev', password: 'password123' } });
  assert.equal(l.status, 200);
  assert.equal(typeof l.body.token, 'string');

  const matches = await call(t.base, 'GET', '/api/matches');
  assert.ok(Array.isArray(matches.body.matches));

  t.simulator.play(3);
  const balls = await call(t.base, 'GET', '/api/matches/demo/balls?since=0');
  assert.ok(Array.isArray(balls.body.balls));
  assert.equal(balls.body.balls.length, 3);
  assert.deepEqual(balls.body.balls.map((b) => b.seq), [1, 2, 3]);

  const { token } = await signup(t, 'pred@test.dev', 'Pred');
  const bad = await call(t.base, 'POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 1, bucket: 'huge' } });
  assert.equal(bad.status, 400);

  const lb = await call(t.base, 'GET', '/api/matches/demo/leaderboard');
  assert.ok(Array.isArray(lb.body.leaderboard));

  const chat = await call(t.base, 'POST', '/api/matches/demo/chat', { token, body: { text: 'hi' } });
  assert.equal(chat.status, 201);
  assert.equal(chat.body.message.text, 'hi');

  const ask = await call(t.base, 'POST', '/api/matches/demo/ask', { body: { question: 'what is the score?' } });
  assert.equal(typeof ask.body.answer, 'string');

  assert.equal((await call(t.base, 'POST', '/api/matches/demo/simulate', { body: { balls: 1 } })).status, 401);
  assert.equal((await call(t.base, 'POST', '/api/matches/demo/simulate', { token, body: { balls: 1 } })).status, 403);
  assert.equal((await call(t.base, 'GET', '/api/matches/nope')).status, 404);
  assert.equal((await call(t.base, 'GET', '/api/unknown')).status, 404);
}));

test('contract: every ball on the WebSocket has type "ball" and an increasing integer seq', withApp(async (t) => {
  const c = await connect(t.wsBase, 0);
  t.simulator.play(5);
  await waitFor(() => c.balls.length === 5);
  let prev = 0;
  for (const b of c.balls) {
    assert.equal(b.type, 'ball');
    assert.equal(Number.isInteger(b.seq), true);
    assert.ok(b.seq > prev);
    prev = b.seq;
  }
  c.ws.close();
}));
