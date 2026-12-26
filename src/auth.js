'use strict';
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [scheme, saltHex, keyHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Roles and sessions are checked on the server for every request. The client never sends a role.
function createAuth(store) {
  function requireAuth(req, res, next) {
    const m = /^Bearer\s+([a-f0-9]{64})$/.exec(req.headers.authorization || '');
    const user = m && store.userByToken(m[1]);
    if (!user) return res.status(401).json({ error: 'login required' });
    req.user = user;
    req.token = m[1];
    next();
  }
  function requireAdmin(req, res, next) {
    if (req.user?.role !== 'admin') return res.status(403).json({ error: 'admin only' });
    next();
  }
  return { requireAuth, requireAdmin };
}

module.exports = { hashPassword, verifyPassword, createAuth };
