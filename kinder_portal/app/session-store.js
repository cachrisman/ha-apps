const { Store } = require('express-session');
const Database = require('better-sqlite3');
const path = require('path');
const config = require('./config');

class SessionStore extends Store {
  constructor() {
    super();
    const dbPath = path.join(config.DATA_DIR, 'sessions.db');
    this.db = new Database(dbPath);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS sessions ' +
      '(sid TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL)'
    );
    this.stmtGet = this.db.prepare('SELECT data, expires FROM sessions WHERE sid = ? AND expires > ?');
    this.stmtSet = this.db.prepare('INSERT OR REPLACE INTO sessions (sid, data, expires) VALUES (?, ?, ?)');
    this.stmtDestroy = this.db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.stmtTouch = this.db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?');
    this.stmtPrune = this.db.prepare('DELETE FROM sessions WHERE expires <= ?');
    setInterval(() => { this.stmtPrune.run(Date.now()); }, 15 * 60 * 1000).unref();
  }

  get(sid, cb) {
    try {
      const row = this.stmtGet.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.data) : null);
    } catch (err) { cb(err); }
  }

  set(sid, session, cb) {
    try {
      const expires = session.cookie && session.cookie.expires
        ? new Date(session.cookie.expires).getTime()
        : Date.now() + 86400000;
      this.stmtSet.run(sid, JSON.stringify(session), expires);
      cb(null);
    } catch (err) { cb(err); }
  }

  destroy(sid, cb) {
    try { this.stmtDestroy.run(sid); cb(null); } catch (err) { cb(err); }
  }

  touch(sid, session, cb) {
    try {
      const expires = session.cookie && session.cookie.expires
        ? new Date(session.cookie.expires).getTime()
        : Date.now() + 86400000;
      this.stmtTouch.run(expires, sid);
      cb(null);
    } catch (err) { cb(err); }
  }
}

function createSessionStore() {
  return new SessionStore();
}

module.exports = { createSessionStore };
