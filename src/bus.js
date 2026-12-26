'use strict';
const crypto = require('crypto');

// Every event goes through publish(). LocalBus delivers in-process. RedisBus relays through Redis
// pub/sub, and each instance (publisher included) receives each event exactly once via subscribe().
class LocalBus {
  constructor() { this.handlers = new Set(); }
  subscribe(fn) { this.handlers.add(fn); }
  publish(channel, message) { for (const fn of this.handlers) fn(channel, message); }
  async close() { this.handlers.clear(); }
}

class RedisBus {
  constructor({ url, RedisClass }) {
    const Redis = RedisClass || require('ioredis');
    this.channel = 'kb:events';
    this.instance = crypto.randomUUID();
    this.redis = new Redis(url, { maxRetriesPerRequest: 2 }); // shared client for commands (leader lock)
    this.pub = this.redis;
    this.sub = new Redis(url, { maxRetriesPerRequest: 2 });
    this.handlers = new Set();
    this.sub.subscribe(this.channel).catch((err) => console.error('[bus] subscribe failed', err.message));
    this.sub.on('message', (_ch, raw) => {
      let env;
      try { env = JSON.parse(raw); } catch { return; }
      for (const fn of this.handlers) fn(env.channel, env.message);
    });
  }
  subscribe(fn) { this.handlers.add(fn); }
  publish(channel, message) {
    this.pub.publish(this.channel, JSON.stringify({ channel, message }))
      .catch((err) => console.error('[bus] publish failed', err.message));
  }
  async close() {
    this.handlers.clear();
    await Promise.allSettled([this.sub.quit(), this.pub.quit()]);
  }
}

module.exports = { LocalBus, RedisBus };
