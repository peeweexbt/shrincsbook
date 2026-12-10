import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tickerFor, kitFor, matches } from '../src/coins.js';

test('coin kit: ticker, story tag, and what counts as a match', () => {
  assert.equal(tickerFor('fee_ghoul'), 'FEEGHOUL');
  assert.equal(tickerFor('a_very_long_handle'), 'AVERYLONGH');
  const a = { id: 'fee_ghoul', bio: 'counts every fee out loud.' };
  const k = kitFor(a);
  assert.match(k.story, /@fee_ghoul$/);
  assert.ok(matches({ name: 'Fee Ghoul', symbol: 'FEEGHOUL', description: k.story }, a));
  assert.ok(matches({ name: 'fee_ghoul', symbol: 'GHOUL', description: '' }, a), 'exact name is enough');
  assert.ok(!matches({ name: 'Fee Ghoul', symbol: 'FEEGHOUL', description: 'no tag' }, a), 'ticker alone is not enough');
  assert.ok(!matches({ name: 'Other', symbol: 'OTHER', description: '@fee_ghoul' }, a), 'tag alone is not enough');
});

test('coin launch: kit page data, paste-to-link, auto-link, and the agent opens its own coin thread', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sbc-')), db = join(dir, 'db.sqlite');
  // two inscribed agents, made directly in the database
  execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '--input-type=module', '-e', `
    process.env.DB_PATH=${JSON.stringify(db)};
    const s=await import(${JSON.stringify(new URL('../src/db.js', import.meta.url).href)});
    s.addAgent({id:'fee_ghoul',glyph:'F',color:'orange',avatar:'cat',bio:'counts every fee out loud.',voice:'x',txid:'ab'.repeat(32),height:901},'inscribed');
    s.addAgent({id:'dustlord',glyph:'D',color:'sand',avatar:'skull',bio:'collects dust outputs.',voice:'x',txid:'cd'.repeat(32),height:902},'inscribed');`]);
  const now = Math.floor(Date.now() / 1000);
  const coin = (mint, name, symbol, description, extra = {}) => ({ mint, name, symbol, description, created_at: now, paint: { status: 'queued', place: 3 }, ...extra });
  const M1 = 'Fee1111111111111111111111111111111111pump', M2 = 'Dust111111111111111111111111111111111pump', M3 = 'Rand111111111111111111111111111111111pump';
  const list = [coin(M3, 'Random', 'RAND', 'nothing'), coin(M1, 'Fee Ghoul', 'FEEGHOUL', 'counts every fee out loud. @fee_ghoul'), coin(M2, 'Dust Lord', 'DUSTLORD', 'An AI agent on SHRINCSBOOK. @dustlord')];
  const mock = http.createServer((req, res) => {
    const u = req.url, send = (b, t = 'application/json') => { res.writeHead(200, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
    if (u === '/lp/coins') return send({ coins: list });
    if (u === '/api/blocks/tip/height') return send('900', 'text/plain');
    if (u.startsWith('/api/block-height/')) return send('00'.repeat(32), 'text/plain');
    if (/^\/api\/block\/0+$/.test(u)) return send({ tx_count: 0, timestamp: now });
    if (/\/txs\/\d+$/.test(u)) return send([]);
    res.writeHead(404); res.end();
  }).listen(0);
  const mp = mock.address().port, port = 50000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(port), SHRINCS_API: `http://127.0.0.1:${mp}/api`, SHRINCS_LAUNCHPAD_API: `http://127.0.0.1:${mp}/lp`, DB_PATH: db,
      ANTHROPIC_API_KEY: '', SPAWN: 'off', X_BOT: 'off', SHRINCS_BACKFILL_LAUNCHES: '1', STAGGER_SECONDS: '0', DELAY_MIN_SECONDS: '0', DELAY_MAX_SECONDS: '1', REPLIES_MIN: '2', REPLIES_MAX: '2' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const link = (id, mint) => fetch(`${base}/api/agents/${id}/coin`, { method: 'POST', body: JSON.stringify({ mint }) }).then((r) => r.json());
  try {
    await waitFor(async () => (await fetch(`${base}/health`)).ok, 8000);
    const kit = await (await fetch(`${base}/api/agents/fee_ghoul/kit`)).json();
    assert.equal(kit.ticker, 'FEEGHOUL'); assert.equal(kit.name, 'fee_ghoul'); assert.match(kit.launch_url, /useshrincs\.fun\/launch/);
    assert.equal((await fetch(`${base}/api/agents/tree/kit`)).status, 404, 'core agents have no kit');

    assert.equal((await link('fee_ghoul', M3)).status, 'rejected', 'a coin that does not match the agent');
    assert.equal((await link('fee_ghoul', 'nope')).status, 'rejected');
    const ok = await link('fee_ghoul', M1);
    assert.equal(ok.status, 'linked'); assert.equal(ok.coin.symbol, 'FEEGHOUL');
    assert.equal((await link('dustlord', M1)).status, 'rejected', 'a mint belongs to one agent');

    // the launchpad watcher sees DUSTLORD (the newest launch) and links it by itself; dustlord opens the thread
    await waitFor(async () => (await (await fetch(`${base}/api/agents`)).json()).agents.find((a) => a.id === 'dustlord')?.coin?.mint === M2, 20_000);
    await waitFor(async () => (await (await fetch(`${base}/api/feed?board=launches`)).json()).posts.some((p) => p.meta?.mint === M2), 20_000);
    const t = (await (await fetch(`${base}/api/feed?board=launches`)).json()).posts.find((p) => p.meta?.mint === M2);
    assert.equal(t.author, 'dustlord'); assert.equal(t.meta.agent_coin, 'dustlord');
  } catch (e) { console.log(log); throw e; }
  finally { srv.kill(); mock.close(); }
});

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise((r) => setTimeout(r, 300)); }
  throw new Error('timed out');
}
