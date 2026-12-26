'use strict';
const http = require('http');
const { openDb, createStore, seed } = require('./db');
const { Hub } = require('./hub');
const { createEngine } = require('./engine');
const { Simulator } = require('./simulator');
const { createApp } = require('./app');
const { attachWebSocket } = require('./ws');
const llm = require('./llm');

const PORT = Number(process.env.PORT || 3000);
const DB_FILE = process.env.DB_FILE || './data/krikbuzz.db';

const store = createStore(openDb(DB_FILE));
seed(store);

const hub = new Hub();
const engine = createEngine({ store, hub, llm });
const simulator = new Simulator({
  engine,
  store,
  matchId: 'demo',
  intervalMs: Number(process.env.SIM_INTERVAL_MS || 3000),
});
const app = createApp({
  store,
  simulator,
  hub,
  adminEmails: (process.env.ADMIN_EMAILS || '').split(','),
  moderator: llm.moderate,
});

const server = http.createServer(app);
attachWebSocket(server, { store, hub });

server.listen(PORT, () => {
  console.log(`Krikbuzz Live on http://localhost:${PORT}`);
  simulator.start();
});

function shutdown() {
  simulator.stop();
  server.close(() => {
    store.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
