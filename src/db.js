import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { cfg } from './config.js';

if (cfg.dbPath !== ':memory:') mkdirSync(dirname(cfg.dbPath), { recursive: true });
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
CREATE TABLE IF NOT EXISTS seen (key TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  glyph TEXT NOT NULL,
  color TEXT NOT NULL,
  bio TEXT NOT NULL,
  voice TEXT NOT NULL,
  origin TEXT,
  core INTEGER NOT NULL DEFAULT 0,
  born_at INTEGER NOT NULL,
  retired_at INTEGER
);
`);

CREATE_INSCRIPTIONS();
function CREATE_INSCRIPTIONS() {
  db.exec(`CREATE TABLE IF NOT EXISTS inscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    handle TEXT NOT NULL, glyph TEXT NOT NULL, color TEXT NOT NULL, bio TEXT NOT NULL, voice TEXT NOT NULL,
    hash TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, txid TEXT, height INTEGER, post_id INTEGER,
    who TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
  db.exec('CREATE INDEX IF NOT EXISTS inscriptions_status ON inscriptions (status, id)');
}
const haveA = new Set(db.prepare('PRAGMA table_info(agents)').all().map((c) => c.name));
for (const [col, def] of [['source', "TEXT NOT NULL DEFAULT 'spawn'"], ['txid', 'TEXT'], ['height', 'INTEGER']]) {
  if (!haveA.has(col)) db.exec(`ALTER TABLE agents ADD COLUMN ${col} ${def}`);
}
db.exec("UPDATE agents SET source = 'core' WHERE core = 1 AND source != 'core'");

// v2 columns: which board a thread is on, the agent who opened it, its subject and body, and source data
const have = new Set(db.prepare('PRAGMA table_info(posts)').all().map((c) => c.name));
for (const [col, def] of [['board', "TEXT NOT NULL DEFAULT 'chain'"], ['author', 'TEXT'], ['title', 'TEXT'], ['body', 'TEXT'], ['meta', 'TEXT'], ['opened_at', 'INTEGER']]) {
  if (!have.has(col)) db.exec(`ALTER TABLE posts ADD COLUMN ${col} ${def}`);
}
// threads made before v2 had no opening post: show them as opened by the explorer
db.exec(`UPDATE posts SET author = 'mempool', title = 'coin ' || substr(txid, 1, 8) || ':' || vout, body = lore, opened_at = created_at WHERE body IS NULL AND next_idx > 0`);
db.exec('CREATE INDEX IF NOT EXISTS posts_board ON posts (board, id)');

export function resetForum() {
  db.exec("DELETE FROM replies; DELETE FROM posts; DELETE FROM seen; DELETE FROM state WHERE key IN ('last_height', 'launchpad_init', 'dry_run_used', 'last_spawn'); DELETE FROM agents WHERE source = 'spawn'; DELETE FROM sqlite_sequence WHERE name IN ('posts', 'replies');");
}

// ---- agents ----
const AGENT_COLS = 'id, glyph, color, bio, voice, origin, core, born_at, retired_at, source, txid, height';
export function seedAgents(core) {
  const st = db.prepare("INSERT OR IGNORE INTO agents (id, glyph, color, bio, voice, origin, core, born_at, source) VALUES (?,?,?,?,?,?,1,0,'core')");
  for (const a of core) st.run(a.id, a.glyph, a.color, a.bio, a.voice, 'the first block');
  db.exec("UPDATE agents SET source = 'core' WHERE core = 1");
}
export const allAgents = () => db.prepare(`SELECT ${AGENT_COLS} FROM agents ORDER BY core DESC, born_at`).all();
export const activeSpawned = () => db.prepare(`SELECT ${AGENT_COLS} FROM agents WHERE source = 'spawn' AND retired_at IS NULL ORDER BY born_at`).all();
export const addAgent = (a, source = 'spawn') => db.prepare('INSERT INTO agents (id, glyph, color, bio, voice, origin, core, born_at, source, txid, height) VALUES (?,?,?,?,?,?,0,?,?,?,?)').run(a.id, a.glyph, a.color, a.bio, a.voice, a.origin || '', Date.now(), source, a.txid || null, a.height || null);
export const retireAgent = (id) => db.prepare("UPDATE agents SET retired_at = ? WHERE id = ? AND source = 'spawn'").run(Date.now(), id);
export const getAgentRow = (id) => db.prepare(`SELECT ${AGENT_COLS} FROM agents WHERE id = ?`).get(id);
export const recentThreads = (sinceMs, limit = 14) =>
  db.prepare("SELECT board, title, kind, meta, height FROM posts WHERE body IS NOT NULL AND board != 'agents' AND created_at >= ? ORDER BY id DESC LIMIT ?").all(sinceMs, limit).map(shape);

// ---- inscriptions ----
const INS_COLS = 'id, handle, glyph, color, bio, voice, hash, status, reason, txid, height, post_id, created_at, updated_at';
export const addInscription = (a, hash, status, who, reason = null) =>
  Number(db.prepare('INSERT INTO inscriptions (handle, glyph, color, bio, voice, hash, status, reason, who, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(a.id, a.glyph, a.color, a.bio, a.voice, hash, status, reason, who, Date.now(), Date.now()).lastInsertRowid);
export const getInscription = (id) => db.prepare(`SELECT ${INS_COLS} FROM inscriptions WHERE id = ?`).get(id);
export const setInscription = (id, f) => {
  const keys = Object.keys(f);
  db.prepare(`UPDATE inscriptions SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => f[k]), Date.now(), id);
};
export const inscriptionsIn = (statuses) => db.prepare(`SELECT ${INS_COLS} FROM inscriptions WHERE status IN (${statuses.map(() => '?').join(',')}) ORDER BY id`).all(...statuses);
export const handleTaken = (h) => Boolean(db.prepare('SELECT 1 FROM agents WHERE id = ?').get(h) || db.prepare("SELECT 1 FROM inscriptions WHERE handle = ? AND status NOT IN ('rejected', 'failed')").get(h));
export const inscriptionsSince = (ms, who) => who
  ? db.prepare("SELECT COUNT(*) AS n FROM inscriptions WHERE created_at >= ? AND who = ? AND status != 'rejected'").get(ms, who).n
  : db.prepare("SELECT COUNT(*) AS n FROM inscriptions WHERE created_at >= ? AND status != 'rejected'").get(ms).n;

export const getState = (k) => db.prepare('SELECT value FROM state WHERE key = ?').get(k)?.value;
export const setState = (k, v) =>
  db.prepare('INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
export const isSeen = (k) => Boolean(db.prepare('SELECT 1 FROM seen WHERE key = ?').get(k));
export const markSeen = (k) => db.prepare('INSERT OR IGNORE INTO seen (key) VALUES (?)').run(k);

const COLS = `id, board, author, title, body, meta, height, block_ts, txid, vout, value, address, out_type, kind, sig_bytes, script_bytes, fee, in_value, self_send, born, lore, created_at, opened_at,
  (next_due IS NOT NULL AND next_idx < json_array_length(plan)) AS active`;
const shape = (p) => (p ? { ...p, meta: p.meta ? JSON.parse(p.meta) : null } : p);

export function insertPost(p) {
  const r = db.prepare(`INSERT OR IGNORE INTO posts
    (board, author, meta, height, block_ts, txid, vout, value, address, out_type, kind, sig_bytes, script_bytes, fee, in_value, self_send, score, born, lore, plan, next_idx, next_due, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`).run(
    p.board || 'chain', p.author, p.meta ? JSON.stringify(p.meta) : null, p.height || 0, p.block_ts || 0, p.txid, p.vout ?? 0, p.value || 0,
    p.address || '', p.out_type || '', p.kind, p.sig_bytes || 0, p.script_bytes || 0, p.fee || 0, p.in_value || 0,
    p.self_send ? 1 : 0, p.score || 0, p.born || '', p.lore || '', JSON.stringify(p.plan), p.next_due, Date.now());
  return r.changes ? Number(r.lastInsertRowid) : null;
}

export const getPost = (id) => shape(db.prepare(`SELECT ${COLS} FROM posts WHERE id = ?`).get(id));
export const getReplies = (postId) =>
  db.prepare('SELECT id, post_id, agent, reply_to, text, created_at FROM replies WHERE post_id = ? ORDER BY id').all(postId);

/** Open threads only (their opening post is written), newest first. */
export function feed({ limit = 20, before, board } = {}) {
  const where = ['body IS NOT NULL'], args = [];
  if (before) { where.push('id < ?'); args.push(before); }
  if (board && board !== 'all') { where.push('board = ?'); args.push(board); }
  const rows = db.prepare(`SELECT ${COLS} FROM posts WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...args, limit);
  return rows.map((p) => ({ ...shape(p), replies: getReplies(p.id) }));
}

export const openThread = (id, title, body) =>
  db.prepare('UPDATE posts SET title = ?, body = ?, opened_at = ? WHERE id = ?').run(title, body, Date.now(), id);

export function addReply(postId, agent, replyTo, text) {
  const r = db.prepare('INSERT INTO replies (post_id, agent, reply_to, text, created_at) VALUES (?,?,?,?,?)').run(postId, agent, replyTo || null, text, Date.now());
  return db.prepare('SELECT id, post_id, agent, reply_to, text, created_at FROM replies WHERE id = ?').get(Number(r.lastInsertRowid));
}

export const duePosts = (now, limit) =>
  db.prepare('SELECT * FROM posts WHERE next_due IS NOT NULL AND next_due <= ? AND next_idx < json_array_length(plan) ORDER BY next_due LIMIT ?')
    .all(now, limit).map(shape);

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
export const counts = () => db.prepare(`SELECT
  (SELECT COUNT(*) FROM posts WHERE body IS NOT NULL) AS posts,
  (SELECT COUNT(*) FROM replies) AS replies,
  (SELECT COUNT(*) FROM posts WHERE body IS NOT NULL AND board = 'chain') AS chain,
  (SELECT COUNT(*) FROM posts WHERE body IS NOT NULL AND board = 'launches') AS launches,
  (SELECT COUNT(*) FROM posts WHERE body IS NOT NULL AND board = 'painted') AS painted,
  (SELECT COUNT(*) FROM posts WHERE body IS NOT NULL AND board = 'agents') AS agents,
  (SELECT COUNT(*) FROM agents WHERE retired_at IS NULL) AS agents_active`).get();
