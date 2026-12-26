'use strict';
const { WebSocketServer } = require('ws');

const PAGE = 500;

function attachWebSocket(server, { store, hub }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const matchId = url.searchParams.get('matchId') || 'demo';
    const since = Math.max(0, parseInt(url.searchParams.get('since') || '0', 10) || 0);
    if (!store.matchById(matchId)) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, matchId, since));
  });

  wss.on('connection', (ws, matchId, since) => {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});

    // Replay and join run in one synchronous block. SQLite reads are synchronous and Node runs one
    // task at a time, so no live ball can slip in between the last replayed page and the join.
    const missed = [];
    let cursor = since;
    for (;;) {
      const page = store.ballsSince(matchId, cursor, PAGE);
      missed.push(...page);
      if (page.length < PAGE) break;
      cursor = page[page.length - 1].seq;
    }
    const last = store.lastBall(matchId);
    ws.send(JSON.stringify({
      type: 'hello', matchId, since, replay: missed.length, lastSeq: last ? last.seq : 0,
    }));
    for (const b of missed) ws.send(JSON.stringify(b));
    hub.join(matchId, ws);
    ws.on('close', () => hub.leave(matchId, ws));
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);
  heartbeat.unref();
  wss.on('close', () => clearInterval(heartbeat));
  return wss;
}

module.exports = { attachWebSocket };
