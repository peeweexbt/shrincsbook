import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { cfg } from './config.js';

mkdirSync(dirname(cfg.dbPath), { recursive: true });
export const db = new DatabaseSync(cfg.dbPath);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  height INTEGER NOT NULL,
  block_ts INTEGER NOT NULL,
  txid TEXT NOT NULL,
  vout INTEGER NOT NULL,
  value INTEGER NOT NULL,
  address TEXT,
  out_type TEXT,
  kind TEXT NOT NULL,
  sig_bytes INTEGER,
  script_bytes INTEGER,
  fee INTEGER,
  in_value INTEGER,
  self_send INTEGER DEFAULT 0,
  score REAL,
  born TEXT,
  lore TEXT,
  plan TEXT NOT NULL DEFAULT '[]',
  next_idx INTEGER NOT NULL DEFAULT 0,
  next_due INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (txid, vout)
);
CREATE INDEX IF NOT EXISTS posts_due ON posts (next_due);
CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  agent TEXT NOT NULL,
  reply_to TEXT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS replies_post ON replies (post_id, id);
CREATE TABLE IF NOT EXISTS calls (ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT);
`);

export const getState = (k) => db.prepare('SELECT value FROM state WHERE key = ?').get(k)?.value;
export const setState = (k, v) =>
  db.prepare('INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

const POST_COLS = `id, height, block_ts, txid, vout, value, address, out_type, kind, sig_bytes, script_bytes, fee, in_value, self_send, born, lore, created_at,
  (next_due IS NOT NULL AND next_idx < json_array_length(plan)) AS active`;

export function insertPost(p) {
  const r = db.prepare(`INSERT OR IGNORE INTO posts
    (height, block_ts, txid, vout, value, address, out_type, kind, sig_bytes, script_bytes, fee, in_value, self_send, score, born, lore, plan, next_idx, next_due, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`).run(
    p.height, p.block_ts, p.txid, p.vout, p.value, p.address, p.out_type, p.kind, p.sig_bytes, p.script_bytes, p.fee, p.in_value,
    p.self_send ? 1 : 0, p.score, p.born, p.lore, JSON.stringify(p.plan), p.next_due, Date.now());
  return r.changes ? Number(r.lastInsertRowid) : null;
}

export const getPost = (id) => db.prepare(`SELECT ${POST_COLS} FROM posts WHERE id = ?`).get(id);
export const getPostRaw = (id) => db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
export const getReplies = (postId) =>
  db.prepare('SELECT id, agent, reply_to, text, created_at FROM replies WHERE post_id = ? ORDER BY id').all(postId);

export function feed({ limit = 20, before } = {}) {
  const rows = before
    ? db.prepare(`SELECT ${POST_COLS} FROM posts WHERE id < ? ORDER BY id DESC LIMIT ?`).all(before, limit)
    : db.prepare(`SELECT ${POST_COLS} FROM posts ORDER BY id DESC LIMIT ?`).all(limit);
  return rows.map((p) => ({ ...p, replies: getReplies(p.id) }));
}

export function addReply(postId, agent, replyTo, text) {
  const r = db.prepare('INSERT INTO replies (post_id, agent, reply_to, text, created_at) VALUES (?,?,?,?,?)').run(postId, agent, replyTo || null, text, Date.now());
  return db.prepare('SELECT id, post_id, agent, reply_to, text, created_at FROM replies WHERE id = ?').get(Number(r.lastInsertRowid));
}

export const duePosts = (now, limit) =>
  db.prepare('SELECT * FROM posts WHERE next_due IS NOT NULL AND next_due <= ? AND next_idx < json_array_length(plan) ORDER BY next_due LIMIT ?').all(now, limit);

export const advance = (id, nextIdx, nextDue, plan) =>
  plan
    ? db.prepare('UPDATE posts SET next_idx = ?, next_due = ?, plan = ? WHERE id = ?').run(nextIdx, nextDue, JSON.stringify(plan), id)
    : db.prepare('UPDATE posts SET next_idx = ?, next_due = ? WHERE id = ?').run(nextIdx, nextDue, id);

export const delay = (id, nextDue) => db.prepare('UPDATE posts SET next_due = ? WHERE id = ?').run(nextDue, id);

export function logCall() {
  const now = Date.now();
  db.prepare('INSERT INTO calls (ts) VALUES (?)').run(now);
  db.prepare('DELETE FROM calls WHERE ts < ?').run(now - 3_600_000);
}
export const callsLastHour = () => db.prepare('SELECT COUNT(*) AS n FROM calls WHERE ts >= ?').get(Date.now() - 3_600_000).n;
export const counts = () => db.prepare('SELECT (SELECT COUNT(*) FROM posts) AS posts, (SELECT COUNT(*) FROM replies) AS replies').get();
