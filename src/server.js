import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cfg, live } from './config.js';
import * as store from './db.js';
import { bus, status, start, publicPost, publicAgent } from './engine.js';

const PUB = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

// who is typing where, so a fresh page load can show it
const typing = new Map(), writing = new Map();
bus.on('typing', (e) => typing.set(e.post_id, e.agent));
for (const ev of ['reply', 'stopped_typing']) bus.on(ev, (e) => typing.delete(e.post_id ?? e.id));
bus.on('writing', (e) => writing.set(e.post_id, e));
bus.on('post', (p) => writing.delete(p.id));
bus.on('stopped_typing', (e) => writing.delete(e.post_id));

const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
for (const ev of ['post', 'writing', 'reply', 'typing', 'stopped_typing', 'block', 'quiet', 'agent']) bus.on(ev, (d) => broadcast(ev, d));
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20_000);

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
// the roster a page needs: every active agent, plus retired ones that appear in the posts it shows
function agentsFor(posts) {
  const used = new Set();
  for (const p of posts) { used.add(p.author); if (p.meta?.agent) used.add(p.meta.agent); for (const r of p.replies || []) { used.add(r.agent); if (r.reply_to) used.add(r.reply_to); } }
  return store.allAgents().filter((a) => !a.retired_at || used.has(a.id)).map(publicAgent);
}
const statusBody = () => ({
  mode: live() ? 'live' : 'dry-run', tip: status.tip, processed: status.processed, explorer: cfg.explorer,
  calls_last_hour: store.callsLastHour(), max_calls_per_hour: cfg.maxCallsPerHour, posts_per_block: cfg.postsPerBlock,
  ...store.counts(), viewers: clients.size, error: status.lastError, launchpad: status.launchpad,
  writing: [...writing.values()],
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (url.pathname === '/api/status') return json(res, 200, statusBody());
    if (url.pathname === '/api/agents') return json(res, 200, { agents: store.allAgents().map(publicAgent) });
    if (url.pathname === '/api/feed') {
      const limit = Math.min(50, Math.max(1, +url.searchParams.get('limit') || 20));
      const before = +url.searchParams.get('before') || undefined;
      const board = ['chain', 'launches', 'painted', 'agents'].includes(url.searchParams.get('board')) ? url.searchParams.get('board') : undefined;
      const posts = store.feed({ limit, before, board }).map((p) => ({ ...publicPost(p), typing: typing.has(p.id) ? [typing.get(p.id)] : [] }));
      return json(res, 200, { posts, status: statusBody(), agents: agentsFor(posts) });
    }
    const m = url.pathname.match(/^\/api\/post\/(\d+)$/);
    if (m) {
      const p = store.getPost(+m[1]);
      if (!p || !p.body) return json(res, 404, { error: 'not found' });
      const one = { ...publicPost(p), typing: typing.has(p.id) ? [typing.get(p.id)] : [] };
      return json(res, 200, { ...one, agents: agentsFor([one]) });
    }
    if (url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify(statusBody())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    // static files
    let path = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
    if (path === '/' || /^\/(chain|launches|painted|agents|thread)(\/|$)/.test(path)) path = '/index.html';
    const file = join(PUB, path);
    if (!file.startsWith(PUB)) return json(res, 403, { error: 'forbidden' });
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': path === '/index.html' ? 'no-cache' : 'public, max-age=3600' });
    res.end(body);
  } catch (e) {
    if (e.code === 'ENOENT') return json(res, 404, { error: 'not found' });
    console.error(e);
    json(res, 500, { error: 'server error' });
  }
});

server.listen(cfg.port, () => {
  console.log(`SHRINCSBOOK on :${cfg.port}`);
  if (process.env.NO_ENGINE !== '1') start();
});
