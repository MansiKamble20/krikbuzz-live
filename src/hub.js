'use strict';
const { LocalBus } = require('./bus');

// Fan-out for one instance. Each match is a room. Messages arrive through the bus, so the same
// code serves one process or many. A socket that falls too far behind is dropped and reconnects
// with ?since=lastSeq, so nothing is lost.
class Hub {
  constructor({ bus = new LocalBus(), maxBufferedBytes = 4 * 1024 * 1024 } = {}) {
    this.bus = bus;
    this.rooms = new Map();
    this.maxBufferedBytes = maxBufferedBytes;
    this.dropped = 0;
    bus.subscribe((matchId, message) => this.deliver(matchId, message));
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

  size(matchId) { return this.rooms.get(matchId)?.size ?? 0; }

  broadcast(matchId, message) { this.bus.publish(matchId, message); }

  deliver(matchId, message) {
    const room = this.rooms.get(matchId);
    if (!room) return 0;
    const payload = JSON.stringify(message); // serialised once, sent to every local socket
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

  async close() { await this.bus.close(); }
}

module.exports = { Hub };
