'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLlm, normalize, keywordBlocked, numbersGrounded, namesGrounded } = require('../src/llm');

const facts = { batter: 'Arjun Mehta', bowler: 'Ravi Chandran', runs: 4, extras: 0, wicket: false };
const reply = (content) => async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

test('moderation sees through spacing, case, repeats and leet spelling', () => {
  assert.equal(keywordBlocked('you are a MORON'), true);
  assert.equal(keywordBlocked('m0000ron!!'), true);
  assert.equal(keywordBlocked('k i l l   y o u r s e l f'), true);
  assert.equal(keywordBlocked('iiidiooot'), true);
  assert.equal(keywordBlocked('great six by Arjun'), false);
});

test('normalisation keeps Devanagari letters so Hindi terms can be listed', () => {
  assert.ok(normalize('शानदार शॉट').includes('\u093e'), 'vowel sign must survive normalisation');
});

test('numbers in commentary must appear in the facts', () => {
  assert.equal(numbersGrounded('Arjun Mehta finds the gap for 4 runs', facts), true);
  assert.equal(numbersGrounded('Arjun Mehta pulls it for 14 runs', facts), false);
});

test('names in commentary must appear in the facts', () => {
  assert.equal(namesGrounded('Arjun Mehta finds the gap', facts), true);
  assert.equal(namesGrounded('Virat Kohli finds the gap', facts), false);
});

test('commentary is accepted only when grounded', async () => {
  const good = createLlm({ apiKey: 'k', fetchImpl: reply('Arjun Mehta finds the gap for 4 runs.') });
  assert.equal(await good.commentary({ ...facts, legal: true, over: 1, ballInOver: 1, wicketType: null, extraType: null }), 'Arjun Mehta finds the gap for 4 runs.');

  const invented = createLlm({ apiKey: 'k', fetchImpl: reply('Virat Kohli pulls it for 14 runs.') });
  assert.equal(await invented.commentary({ ...facts, legal: true, over: 1, ballInOver: 1, wicketType: null, extraType: null }), null);
});

test('innings highlights from the model are rejected unless every line is grounded', async () => {
  const lines = ['Arjun Mehta top-scored with 10 off 2 balls.', '2 fours and 1 six in the innings.'];
  const ok = createLlm({ apiKey: 'k', fetchImpl: reply(JSON.stringify(['Arjun Mehta led with 10 off 2 balls.', '2 fours and 1 six were hit.'])) });
  assert.equal((await ok.highlights({ lines })).length, 2);
  const bad = createLlm({ apiKey: 'k', fetchImpl: reply(JSON.stringify(['Arjun Mehta led with 99 off 2 balls.', 'x'])) });
  assert.equal(await bad.highlights({ lines }), null);
  const notJson = createLlm({ apiKey: 'k', fetchImpl: reply('not json') });
  assert.equal(await notJson.highlights({ lines }), null);
});

test('moderation: keyword block needs no model; model verdict applies; model failure keeps the keyword result', async () => {
  const noKey = createLlm({ apiKey: '' });
  assert.equal((await noKey.moderate('you idiot')).blocked, true);
  assert.equal((await noKey.moderate('nice shot')).blocked, false);

  const verdictBlock = createLlm({ apiKey: 'k', fetchImpl: reply('BLOCK') });
  assert.equal((await verdictBlock.moderate('buy my spam')).blocked, true);

  const verdictAllow = createLlm({ apiKey: 'k', fetchImpl: reply('ALLOW') });
  assert.equal((await verdictAllow.moderate('what a finish')).blocked, false);

  const down = createLlm({ apiKey: 'k', fetchImpl: async () => { throw new Error('network'); } });
  assert.equal((await down.moderate('what a finish')).blocked, false);
  assert.equal((await down.moderate('you moron')).blocked, true);
});
