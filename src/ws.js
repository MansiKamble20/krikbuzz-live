'use strict';
const { WebSocketServer } = require('ws');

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

    // Replay and subscribe in one synchronous block. Node is single-threaded and the
    // SQLite read is synchronous, so no live ball can be broadcast between the replay and the join.
    const missed = store.ballsSince(matchId, since);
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
