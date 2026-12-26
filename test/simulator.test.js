'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withApp, seeded } = require('./helpers');
const { Simulator } = require('../src/simulator');

test('data model invariants hold across many innings', withApp(async (t) => {
  t.simulator.play(600);
  const innings = [...new Set(t.store.allBalls('demo').map((b) => b.innings))];
  assert.ok(innings.length >= 2, 'expected several innings in 600 balls');
  for (const n of innings) {
    const balls = t.store.inningsBalls('demo', n);
    let wickets = 0;
    let legalInOver = 0;
    let over = 1;
    for (const b of balls) {
      assert.equal(b.over, over, `innings ${n}: over number`);
      if (b.legal) {
        legalInOver++;
        assert.equal(b.ballInOver, legalInOver, `innings ${n}: legal ball count in over`);
        if (legalInOver === 6) { over++; legalInOver = 0; }
      }
      if (b.wicket) wickets++;
    }
    assert.ok(wickets <= 10, `innings ${n} has ${wickets} wickets`);
  }
}));

test('a new instance resumes mid-innings from stored balls, not from memory', withApp(async (t) => {
  t.simulator.play(7);
  const takeover = new Simulator({ engine: t.engine, store: t.store, matchId: 'demo', rng: seeded(9) });
  takeover.play(5);
  const balls = t.store.allBalls('demo');
  assert.equal(balls.length, 12);
  assert.deepEqual(balls.map((b) => b.seq), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.ok(balls.every((b) => b.innings === 1), 'takeover must not start a new innings mid-way');
}));
