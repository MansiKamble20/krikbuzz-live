'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreFor, bucketOf } = require('../src/cricket');
const { openOver } = require('../src/app');
const { createStore, openDb, seed } = require('../src/db');

// Pure scoring rules: 10 exact, 3 adjacent, 0 otherwise.
test('scoring table covers every pair of buckets', () => {
  const B = ['0-5', '6-10', '11+'];
  const expect = { '0-5': { '0-5': 10, '6-10': 3, '11+': 0 }, '6-10': { '0-5': 3, '6-10': 10, '11+': 3 }, '11+': { '0-5': 0, '6-10': 3, '11+': 10 } };
  for (const p of B) for (const a of B) assert.equal(scoreFor(p, a), expect[p][a], `${p} vs ${a}`);
});

test('bucket boundaries', () => {
  assert.equal(bucketOf(0), '0-5');
  assert.equal(bucketOf(5), '0-5');
  assert.equal(bucketOf(6), '6-10');
  assert.equal(bucketOf(10), '6-10');
  assert.equal(bucketOf(11), '11+');
});

test('openOver moves to the next over when a ball is stored and to the next innings after a completed innings', () => {
  const store = createStore(openDb(':memory:'));
  seed(store);
  assert.deepEqual(openOver(store, 'demo'), { innings: 1, over: 1 });
  const base = { innings: 1, over: 1, ballInOver: 1, legal: true, batter: 'Arjun Mehta', bowler: 'Ravi Chandran', runs: 1, extras: 0, extraType: null, wicket: false, wicketType: null, commentary: '' };
  store.insertBall('demo', base);
  assert.deepEqual(openOver(store, 'demo'), { innings: 1, over: 2 });
  for (let i = 0; i < 10; i++) store.insertBall('demo', { ...base, batter: 'Kabir Rao', runs: 0, wicket: true, wicketType: 'bowled', ballInOver: 2 + i, legal: true });
  assert.deepEqual(openOver(store, 'demo'), { innings: 2, over: 1 });
  store.db.close();
});
