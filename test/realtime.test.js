'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withApp, connect, sleep, waitFor } = require('./helpers');

const CLIENTS = 50;
const BALLS = 25;

test('50 clients: every ball reaches every client within 1 s, in order, without duplicates', withApp(async (t) => {
  const clients = await Promise.all(Array.from({ length: CLIENTS }, () => connect(t.wsBase, 0)));
  for (let i = 0; i < BALLS; i++) {
    t.simulator.step();
    await sleep(5);
  }
  await waitFor(() => clients.every((c) => c.balls.length === BALLS), 5000);

  const expected = Array.from({ length: BALLS }, (_, i) => i + 1);
  for (const c of clients) {
    assert.deepEqual(c.balls.map((b) => b.seq), expected);
  }
  for (const seq of expected) {
    const times = clients.map((c) => c.recv.get(seq));
    const spread = Math.max(...times) - Math.min(...times);
    assert.ok(spread < 1000, `ball ${seq} spread ${spread}ms exceeds 1 s`);
  }
  clients.forEach((c) => c.ws.close());
}));

test('reconnect: missed balls are replayed in order before live balls', withApp(async (t) => {
  t.simulator.play(5);
  const first = await connect(t.wsBase, 0);
  await waitFor(() => first.balls.length === 5);
  first.ws.close();
  await sleep(20);

  t.simulator.play(10); // seq 6..15 are missed while disconnected
  const again = await connect(t.wsBase, 5);
  assert.equal(again.hello.replay, 10);
  await waitFor(() => again.balls.length === 10);
  assert.deepEqual(again.balls.map((b) => b.seq), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);

  t.simulator.step();
  await waitFor(() => again.balls.length === 11);
  assert.equal(again.balls[10].seq, 16);
  again.ws.close();
}));

test('a reconnecting client that is far behind is caught up across pages', withApp(async (t) => {
  t.simulator.play(1200);
  const late = await connect(t.wsBase, 0);
  await waitFor(() => late.balls.length === 1200, 5000);
  assert.deepEqual(late.balls.map((b) => b.seq), Array.from({ length: 1200 }, (_, i) => i + 1));
  late.ws.close();
}));
