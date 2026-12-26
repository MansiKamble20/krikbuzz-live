'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { answerQuestion, REFUSAL } = require('../src/ask');
const { inningsSummary } = require('../src/cricket');

const b = (o) => ({
  innings: 1, over: 1, ballInOver: 1, legal: true, batter: 'Arjun Mehta', bowler: 'Ravi Chandran',
  runs: 0, extras: 0, extraType: null, wicket: false, wicketType: null, ...o,
  total: (o.runs || 0) + (o.extras || 0),
});

const balls = [
  b({ runs: 4 }),
  b({ runs: 6, ballInOver: 2 }),
  b({ runs: 1, ballInOver: 3, batter: 'Kabir Rao' }),
  b({ wicket: true, wicketType: 'caught', ballInOver: 4, batter: 'Kabir Rao', bowler: 'Harsh Patil' }),
  b({ runs: 0, ballInOver: 5, batter: 'Vihaan Joshi' }),
];
const TEAMS = ['Mumbai Mavericks', 'Chennai Chargers'];
const ask = (q, list = balls) => answerQuestion(q, list, { teams: TEAMS });

test('top scorer is computed from stored balls', () => {
  assert.equal(ask('who is the top scorer?'), 'Arjun Mehta is the top scorer with 10 runs off 2 balls across the match so far.');
});

test('run rate matches the scoreboard exactly', () => {
  const rr = inningsSummary(balls).runRate;
  assert.ok(ask('what is the run rate?').includes(String(rr)));
});

test('score line matches the scoreboard', () => {
  assert.match(ask('what is the score?'), /Innings 1: 11\/1 in 0\.5 overs/);
});

test('batters at the crease are listed from the data', () => {
  const a = ask('who is batting?');
  assert.ok(a.includes('Arjun Mehta 10 (2)'));
  assert.ok(a.includes('Vihaan Joshi 0 (1)'));
  assert.ok(!a.includes('Kabir Rao'), 'Kabir Rao is out and must not be listed');
});

test('last wicket is described from the data', () => {
  assert.equal(ask('what was the last wicket?'), 'Last wicket: Kabir Rao caught off Harsh Patil, in over 1.');
});

test('player questions use the stored figures', () => {
  assert.match(ask('how many runs did arjun mehta score?'), /Arjun Mehta has 10 off 2 balls/);
});

test('names that never appeared in the match are refused, not guessed', () => {
  assert.equal(ask('How many runs did Virat Kohli score?'), "I have no data for Virat in this match, so I can't answer that.");
});

test('predictions are refused', () => {
  assert.match(ask('who will win?'), /can't predict/);
});

test('questions the data cannot answer are refused', () => {
  assert.equal(answerQuestion('what is the weather in Mumbai?', balls, { teams: TEAMS }), REFUSAL);
});

test('an over not yet bowled is reported as such, never given a number', () => {
  assert.equal(ask('what did over 9 go for?'), 'Over 9 has not been bowled in innings 1 yet.');
});

test('no balls means nothing to report', () => {
  assert.match(ask('what is the score?', []), /No balls have been bowled/);
});
