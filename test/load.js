#!/usr/bin/env node
'use strict';
// Live-link load test. Run it against your deployed URL:
//   node test/load.js https://your-host 50 60
// Passes when every ball reaches every client and the spread between the first and last client
// to receive each ball is under 1 s. Spread uses one clock, so it is valid across the internet.
const WebSocket = require('ws');

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const CLIENTS = Number(process.argv[3] || 50);
const SECONDS = Number(process.argv[4] || 60);
const wsBase = base.replace(/^http/, 'ws');

(async () => {
  const { lastSeq } = await (await fetch(`${base}/api/matches/demo`)).json();
  const arrivals = new Map(); // seq -> [receipt times]
  const sockets = [];
  let duplicates = 0;
  let reconnects = 0;

  const open = () => {
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${lastSeq}`);
    const seen = new Set();
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.type !== 'ball') return;
      if (seen.has(m.seq)) { duplicates++; return; }
      seen.add(m.seq);
      if (!arrivals.has(m.seq)) arrivals.set(m.seq, []);
      arrivals.get(m.seq).push(Date.now());
    });
    ws.on('close', () => { reconnects++; });
    sockets.push(ws);
  };

  for (let i = 0; i < CLIENTS; i++) open();
  await new Promise((r) => setTimeout(r, SECONDS * 1000));
  sockets.forEach((ws) => ws.terminate());

  // Ignore balls still in flight when the test stopped.
  const settled = [...arrivals.entries()].filter(([, times]) => times.length > 0);
  const complete = settled.filter(([, times]) => times.length === CLIENTS);
  const spreads = complete.map(([, t]) => Math.max(...t) - Math.min(...t)).sort((a, b) => a - b);
  const pct = (p) => (spreads.length ? spreads[Math.min(spreads.length - 1, Math.floor(p * spreads.length))] : 0);
  const worst = spreads.length ? spreads[spreads.length - 1] : 0;
  const pass = settled.length > 0 && complete.length === settled.length && worst < 1000;

  console.log(`clients: ${CLIENTS}   seconds: ${SECONDS}   balls observed: ${settled.length}`);
  console.log(`delivered to every client: ${complete.length}/${settled.length}   duplicates: ${duplicates}   closed sockets: ${reconnects}`);
  console.log(`fan-out spread  p50 ${pct(0.5)} ms   p95 ${pct(0.95)} ms   max ${worst} ms   (limit 1000 ms)`);
  console.log(pass ? 'RESULT: PASS' : 'RESULT: FAIL');
  process.exit(pass ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
