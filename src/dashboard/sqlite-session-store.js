import session from 'express-session';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export class SQLiteSessionStore extends session.Store {
  constructor(filename) {
    super();
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      expired INTEGER NOT NULL,
      sess TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired);`);
    this.getStmt = this.db.prepare('SELECT sess, expired FROM sessions WHERE sid = ?');
    this.setStmt = this.db.prepare('INSERT INTO sessions(sid, expired, sess) VALUES(?, ?, ?) ON CONFLICT(sid) DO UPDATE SET expired=excluded.expired, sess=excluded.sess');
    this.destroyStmt = this.db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.db.prepare('DELETE FROM sessions WHERE expired <= ?').run(Date.now());
  }

  get(sid, callback) {
    try {
      const row = this.getStmt.get(sid);
      if (!row) return callback(null, null);
      if (row.expired <= Date.now()) {
        this.destroyStmt.run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.sess));
    } catch (error) { callback(error); }
  }

  set(sid, sess, callback = () => {}) {
    try {
      const expires = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + (sess.cookie?.maxAge || 86400000);
      this.setStmt.run(sid, expires, JSON.stringify(sess));
      callback(null);
    } catch (error) { callback(error); }
  }

  destroy(sid, callback = () => {}) {
    try { this.destroyStmt.run(sid); callback(null); }
    catch (error) { callback(error); }
  }

  touch(sid, sess, callback = () => {}) { this.set(sid, sess, callback); }
}
