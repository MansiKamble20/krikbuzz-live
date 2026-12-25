'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  bucketOf, scoreFor, inningsSummary, highlights, templateCommentary,
} = require('../src/cricket');

const ball = (o = {}) => {
  const b = {
    innings: 1, over: 1, ballInOver: 1, legal: true, batter: 'A', bowler: 'X',
    runs: 0, extras: 0, extraType: null, wicket: false, wicketType: null, ...o,
  };
  b.total = b.runs + b.extras;
  return b;
};

test('buckets split at 5 and 10', () => {
  assert.equal(bucketOf(0), '0-5');
  assert.equal(bucketOf(5), '0-5');
  assert.equal(bucketOf(6), '6-10');
  assert.equal(bucketOf(10), '6-10');
  assert.equal(bucketOf(11), '11+');
});

test('scoring is 10 for exact, 3 for adjacent, 0 otherwise', () => {
  assert.equal(scoreFor('6-10', '6-10'), 10);
  assert.equal(scoreFor('0-5', '6-10'), 3);
  assert.equal(scoreFor('11+', '6-10'), 3);
  assert.equal(scoreFor('0-5', '11+'), 0);
});

test('overs and run rate count legal balls only', () => {
  const s = inningsSummary([
    ball({ runs: 4 }),
    ball({ legal: false, extras: 1, extraType: 'wide' }),
    ball({ runs: 1, ballInOver: 2, batter: 'B' }),
    ball({ wicket: true, wicketType: 'bowled', ballInOver: 3 }),
  ]);
  assert.equal(s.runs, 6);
  assert.equal(s.wickets, 1);
  assert.equal(s.legalBalls, 3);
  assert.equal(s.overs, '0.3');
  assert.equal(s.runRate, 12);
  assert.equal(s.complete, false);
});

test('innings completes on ten wickets', () => {
  const balls = Array.from({ length: 10 }, (_, i) => ball({ wicket: true, wicketType: 'caught', ballInOver: (i % 6) + 1 }));
  assert.equal(inningsSummary(balls).complete, true);
});

test('highlights are grounded and capped at three', () => {
  const s = inningsSummary([
    ball({ batter: 'A', runs: 4 }), ball({ batter: 'A', runs: 6, ballInOver: 2 }),
    ball({ batter: 'B', bowler: 'Y', wicket: true, wicketType: 'lbw', ballInOver: 3 }),
  ]);
  const h = highlights(s);
  assert.ok(h.length <= 3);
  assert.ok(h[0].includes('A top-scored with 10 off 2 balls'));
});

test('template commentary uses only ball fields', () => {
  assert.match(templateCommentary(ball({ wicket: true, wicketType: 'bowled', batter: 'Z' })), /Out! X gets Z, bowled/);
  assert.match(templateCommentary(ball({ runs: 6 })), /SIX!/);
});
