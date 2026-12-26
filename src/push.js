'use strict';
const fs = require('fs');
const path = require('path');

// VAPID keys identify this server to push services. Use env keys in production; otherwise keys
// are generated once and kept in data/vapid.json so existing subscriptions keep working.
function loadVapid({ file, env = process.env }) {
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  }
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved.publicKey && saved.privateKey) return saved;
  } catch { /* first run */ }
  const keys = require('web-push').generateVAPIDKeys();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}

function webPushSender(vapid, subject) {
  const webpush = require('web-push');
  webpush.setVapidDetails(subject, vapid.publicKey, vapid.privateKey);
  return (sub, payload) => webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    payload,
    { TTL: 60 },
  );
}

class Pusher {
  constructor({ store, sender }) {
    this.store = store;
    this.sender = sender;
  }

  async wicket(matchId, info) {
    const payload = JSON.stringify({
      title: `WICKET! ${info.batter} ${info.wicketType}`,
      body: `${info.bowler} strikes. ${info.score} after ${info.overs} overs.`,
      url: '/',
      tag: `wicket-${matchId}-${info.innings}-${info.wickets}`,
    });
    const subs = this.store.pushFor(matchId);
    const results = await Promise.allSettled(subs.map((s) => this.sender(s, payload)));
    // 404 and 410 mean the subscription is gone for good, so it is removed.
    results.forEach((r, i) => {
      if (r.status === 'rejected' && [404, 410].includes(r.reason?.statusCode)) this.store.pushDelete(subs[i].endpoint);
    });
    return {
      sent: results.filter((r) => r.status === 'fulfilled').length,
      failed: results.filter((r) => r.status === 'rejected').length,
    };
  }
}

module.exports = { loadVapid, webPushSender, Pusher };
