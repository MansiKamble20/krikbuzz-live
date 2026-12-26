'use strict';

// In-process fan-out. Each match is a room. Sockets that fall too far behind are dropped and
// reconnect with ?since=lastSeq, so nothing is lost.
class Hub {
  constructor({ maxBufferedBytes = 4 * 1024 * 1024 } = {}) {
    this.rooms = new Map();
    this.maxBufferedBytes = maxBufferedBytes;
    this.dropped = 0;
  }

  join(matchId, ws) {
    let room = this.rooms.get(matchId);
    if (!room) this.rooms.set(matchId, (room = new Set()));
    room.add(ws);
  }

  leave(matchId, ws) {
    const room = this.rooms.get(matchId);
    if (!room) return;
    room.delete(ws);
    if (!room.size) this.rooms.delete(matchId);
  }

  size(matchId) {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  broadcast(matchId, message) {
    const room = this.rooms.get(matchId);
    if (!room) return 0;
    const payload = JSON.stringify(message); // serialised once, sent to every socket
    let sent = 0;
    for (const ws of room) {
      if (ws.readyState !== 1) continue;
      if (ws.bufferedAmount > this.maxBufferedBytes) {
        this.dropped++;
        room.delete(ws);
        ws.terminate();
        continue;
      }
      ws.send(payload);
      sent++;
    }
    return sent;
  }
}

module.exports = { Hub };
