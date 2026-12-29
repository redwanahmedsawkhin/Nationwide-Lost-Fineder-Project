'use strict';

const session = require('express-session');
const db = require('./database');
const env = require('./environment');

/**
 * Persistent MySQL-compatible express-session Store backed by the `sessions` table.
 * Survives application restarts and operates seamlessly on both MySQL 8.x and SQLite test fallback.
 */
class DatabaseSessionStore extends session.Store {
  constructor(options = {}) {
    super();
    this.ttlSeconds = options.ttlSeconds || Math.floor(env.session.cookieMaxAgeMs / 1000);
    this.cleanupIntervalMs = options.cleanupIntervalMs || 15 * 60 * 1000;
    this._timer = null;
    // Skip background polling timers in serverless containers (Vercel freezes idle instances between requests)
    if (!env.isServerless) {
      this._timer = setInterval(() => {
        this.clearExpired().catch(() => {});
      }, this.cleanupIntervalMs);
      if (this._timer.unref) {
        this._timer.unref();
      }
    }
  }

  _calcExpires(sess) {
    if (sess && sess.cookie && sess.cookie.expires) {
      return Math.floor(new Date(sess.cookie.expires).getTime() / 1000);
    }
    if (sess && sess.cookie && typeof sess.cookie.maxAge === 'number') {
      return Math.floor((Date.now() + sess.cookie.maxAge) / 1000);
    }
    return Math.floor(Date.now() / 1000) + this.ttlSeconds;
  }

  get(sid, callback) {
    const nowSec = Math.floor(Date.now() / 1000);
    db.queryOne('SELECT data, expires FROM sessions WHERE session_id = ?', [sid])
      .then((row) => {
        if (!row) return callback(null, null);
        if (Number(row.expires) < nowSec) {
          return this.destroy(sid, () => callback(null, null));
        }
        try {
          const parsed = JSON.parse(row.data);
          return callback(null, parsed);
        } catch (err) {
          return callback(err);
        }
      })
      .catch((err) => callback(err));
  }

  set(sid, sess, callback = () => {}) {
    const expires = this._calcExpires(sess);
    const data = JSON.stringify(sess);
    const isSqlite = (db.getActiveClient() || env.db.client) === 'sqlite';
    const sql = isSqlite
      ? 'INSERT INTO sessions (session_id, expires, data) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET expires = excluded.expires, data = excluded.data, updated_at = CURRENT_TIMESTAMP'
      : 'INSERT INTO sessions (session_id, expires, data) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE expires = VALUES(expires), data = VALUES(data)';
    db.execute(sql, [sid, expires, data])
      .then(() => {
        if (env.isServerless && Math.random() < 0.02) {
          this.clearExpired().catch(() => {});
        }
        return callback(null);
      })
      .catch((err) => callback(err));
  }

  destroy(sid, callback = () => {}) {
    db.execute('DELETE FROM sessions WHERE session_id = ?', [sid])
      .then(() => callback(null))
      .catch((err) => callback(err));
  }

  touch(sid, sess, callback = () => {}) {
    const expires = this._calcExpires(sess);
    db.execute('UPDATE sessions SET expires = ? WHERE session_id = ?', [expires, sid])
      .then(() => callback(null))
      .catch((err) => callback(err));
  }

  async clearExpired() {
    if (!db.getActiveClient()) return;
    const nowSec = Math.floor(Date.now() / 1000);
    await db.execute('DELETE FROM sessions WHERE expires < ?', [nowSec]);
  }
}

const sessionStore = new DatabaseSessionStore();

const sessionMiddleware = session({
  name: env.session.name,
  secret: env.session.secret,
  store: sessionStore,
  proxy: env.trustProxy !== false,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: env.session.cookieSameSite,
    secure: env.session.cookieSecure,
    maxAge: env.session.cookieMaxAgeMs
  }
});

module.exports = sessionMiddleware;
module.exports.sessionStore = sessionStore;
module.exports.DatabaseSessionStore = DatabaseSessionStore;
