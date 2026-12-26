'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { withApp, signup, call, waitFor } = require('./helpers');

test('a wicket pushes to every subscriber; expired subscriptions are removed', async () => {
  const sent = [];
  const sender = async (sub, payload) => {
    sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    if (sub.endpoint.includes('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
  };
  await withApp(async (t) => {
    const { token } = await signup(t, 'fan@push.test', 'PushFan');
    await call(t.base, 'POST', '/api/push/subscribe', { token, body: { endpoint: 'https://push.example/ok', keys: { p256dh: 'a', auth: 'b' } } });
    await call(t.base, 'POST', '/api/push/subscribe', { token, body: { endpoint: 'https://push.example/gone', keys: { p256dh: 'a', auth: 'b' } } });

    t.engine.recordBall('demo', {
      innings: 1, over: 1, ballInOver: 1, legal: true, batter: 'Arjun Mehta', bowler: 'Ravi Chandran',
      runs: 0, extras: 0, extraType: null, wicket: false, wicketType: null,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(sent.length, 0, 'a dot ball must not notify');

    t.engine.recordBall('demo', {
      innings: 1, over: 1, ballInOver: 2, legal: true, batter: 'Arjun Mehta', bowler: 'Ravi Chandran',
      runs: 0, extras: 0, extraType: null, wicket: true, wicketType: 'bowled',
    });
    await waitFor(() => sent.length === 2);
    assert.match(sent[0].payload.title, /WICKET! Arjun Mehta bowled/);
    assert.match(sent[0].payload.body, /after 0\.2 overs/);
    await waitFor(() => t.store.pushFor('demo').length === 1);
    assert.equal(t.store.pushFor('demo')[0].endpoint, 'https://push.example/ok');
  }, { sender })();
});
