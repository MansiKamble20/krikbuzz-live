'use strict';
const http = require('http');
const path = require('path');
const { openDb, createStore, seed } = require('./db');
const { LocalBus, RedisBus } = require('./bus');
const { LocalLock, RedisLock } = require('./leader');
const { Hub } = require('./hub');
const { createEngine } = require('./engine');
const { Simulator } = require('./simulator');
const { createApp } = require('./app');
const { attachWebSocket } = require('./ws');
const { createLlm } = require('./llm');
const { loadVapid, webPushSender, Pusher } = require('./push');

const env = process.env;
const PORT = Number(env.PORT || 3000);
const DB_FILE = env.DB_FILE || './data/krikbuzz.db';

const store = createStore(openDb(DB_FILE));
store.purgeExpiredSessions();
seed(store);

const llm = createLlm();
const bus = env.REDIS_URL ? new RedisBus({ url: env.REDIS_URL }) : new LocalBus();
const hub = new Hub({ bus });
const vapid = loadVapid({ file: path.join(path.dirname(DB_FILE), 'vapid.json') });
const pusher = new Pusher({
  store,
  sender: webPushSender(vapid, env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.local'),
});
const engine = createEngine({ store, hub, llm, notifier: pusher });
const simulator = new Simulator({ engine, store, matchId: 'demo', intervalMs: Number(env.SIM_INTERVAL_MS || 3000) });
const lock = env.REDIS_URL ? new RedisLock({ redis: bus.redis }) : new LocalLock();

const app = createApp({
  store,
  simulator,
  hub,
  adminEmails: (env.ADMIN_EMAILS || '').split(','),
  moderator: llm.moderate,
  pusher,
  vapidPublicKey: vapid.publicKey,
  isLeader: () => lock.leader,
});
const server = http.createServer(app);
attachWebSocket(server, { store, hub });

// Every instance serves clients. Only the leader writes balls, so a dead leader is replaced after the lock TTL.
async function electLeader() {
  const check = async () => {
    const was = lock.leader;
    const now = await lock.tryAcquire();
    if (now && !was) { console.log('[leader] this instance drives the demo match'); simulator.start(); }
    if (!now && was) { console.log('[leader] standing by'); simulator.stop(); }
  };
  await check();
  return setInterval(() => check().catch((err) => console.error('[leader]', err.message)), 2000);
}

let leaderTimer = null;
server.listen(PORT, async () => {
  console.log(`Krikbuzz Live on http://localhost:${PORT}`);
  leaderTimer = await electLeader();
});

async function shutdown() {
  clearInterval(leaderTimer);
  simulator.stop();
  await lock.release().catch(() => {});
  server.close();
  await hub.close().catch(() => {});
  store.db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
