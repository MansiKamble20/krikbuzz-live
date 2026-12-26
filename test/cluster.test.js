'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { boot, connect, sleep, waitFor } = require('./helpers');
const { RedisBus } = require('../src/bus');

// Runs only when REDIS_URL is set. Two instances share one database file and one Redis channel.
test('two instances over Redis: every client on either instance gets every ball, once, in order',
  { skip: !process.env.REDIS_URL && 'set REDIS_URL to run the two-instance test' }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kb-cluster-'));
    const dbFile = path.join(dir, 'k.db');
    const url = process.env.REDIS_URL;
    const A = await boot({ dbFile, bus: new RedisBus({ url }) });
    const B = await boot({ dbFile, bus: new RedisBus({ url }) });
    try {
      await sleep(200); // let both subscribers attach
      const clients = [
        ...(await Promise.all([0, 1, 2, 3, 4].map(() => connect(A.wsBase, 0)))),
        ...(await Promise.all([0, 1, 2, 3, 4].map(() => connect(B.wsBase, 0)))),
      ];
      A.simulator.play(20); // only instance A writes balls
      await waitFor(() => clients.every((c) => c.balls.length === 20), 5000);
      for (const c of clients) {
        assert.deepEqual(c.balls.map((b) => b.seq), Array.from({ length: 20 }, (_, i) => i + 1));
      }
      clients.forEach((c) => c.ws.close());
    } finally {
      await A.close();
      await B.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
