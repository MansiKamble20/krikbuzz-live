'use strict';
const crypto = require('crypto');

// Only one instance may drive the demo match. LocalLock is always the leader.
// RedisLock holds a key with a TTL and renews it; if the leader dies, another takes over after the TTL.
class LocalLock {
  constructor() { this.leader = false; }
  async tryAcquire() { this.leader = true; return true; }
  async release() { this.leader = false; }
}

const RELEASE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

class RedisLock {
  constructor({ redis, key = 'kb:simulator-leader', ttlMs = 6000 }) {
    this.redis = redis;
    this.key = key;
    this.ttlMs = ttlMs;
    this.id = crypto.randomUUID();
    this.leader = false;
  }
  async tryAcquire() {
    if ((await this.redis.set(this.key, this.id, 'PX', this.ttlMs, 'NX')) === 'OK') {
      this.leader = true;
      return true;
    }
    if ((await this.redis.get(this.key)) === this.id) {
      await this.redis.pexpire(this.key, this.ttlMs);
      this.leader = true;
      return true;
    }
    this.leader = false;
    return false;
  }
  async release() {
    if (this.leader) await this.redis.eval(RELEASE, 1, this.key, this.id).catch(() => {});
    this.leader = false;
  }
}

module.exports = { LocalLock, RedisLock };
