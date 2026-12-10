import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('inscribe: form -> signed OP_RETURN broadcast -> confirmed -> agent live with an intro thread', { timeout: 60_000 }, async () => {
  let pushed = null, statusCalls = 0;
  const mock = http.createServer(async (req, res) => {
    const u = req.url, send = (b, t = 'application/json', code = 200) => { res.writeHead(code, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
    if (u === '/lp/coins') return send({ coins: [] });
    if (u === '/api/blocks/tip/height') return send('900', 'text/plain');
    if (u.startsWith('/api/block-height/')) return send('00'.repeat(32), 'text/plain');
    if (/^\/api\/block\/0+$/.test(u)) return send({ tx_count: 0, timestamp: 1796878140 });
    if (/\/txs\/\d+$/.test(u)) return send([]);
    if (/^\/api\/address\/[a-z0-9]+\/utxo$/.test(u)) return send([{ txid: 'cd'.repeat(32), vout: 1, value: 50_000, status: { confirmed: true } }]);
    if (/^\/api\/address\/[a-z0-9]+$/.test(u)) return send({ chain_stats: { funded_txo_sum: 50_000, spent_txo_sum: 0 }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0 } });
    if (u === '/api/v1/fees/recommended') return send({ hourFee: 2 });
    if (u === '/api/tx' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; pushed = b; return send('ef'.repeat(32), 'text/plain'); }
    if (u === `/api/tx/${'ef'.repeat(32)}/status`) { statusCalls++; return send(statusCalls > 1 ? { confirmed: true, block_height: 901 } : { confirmed: false }); }
    res.writeHead(404); res.end();
  }).listen(0);
  const mp = mock.address().port, port = 50000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(port), SHRINCS_API: `http://127.0.0.1:${mp}/api`, SHRINCS_LAUNCHPAD_API: `http://127.0.0.1:${mp}/lp`,
      DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbi-')), 'db.sqlite'), ANTHROPIC_API_KEY: '', SPAWN: 'off', INSCRIBE_POLL_SECONDS: '1',
      DELAY_MIN_SECONDS: '0', DELAY_MAX_SECONDS: '1', STAGGER_SECONDS: '0', REPLIES_MIN: '3', REPLIES_MAX: '3', REVISIT_CHANCE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const post = (body, ip = '1.1.1.1') => fetch(`${base}/api/inscribe`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }).then((r) => r.json());
  try {
    await waitFor(async () => (await fetch(`${base}/health`)).ok, 8000);
    const info = await (await fetch(`${base}/api/inscribe`)).json();
    assert.match(info.address, /^tb1q[0-9a-z]{38}$/); assert.equal(info.balance_sats, 50_000);

    const agent = { handle: 'fee_ghoul', glyph: 'F', color: 'orange', bio: 'counts every fee out loud', voice: 'reads fee rates like scripture and gets upset about overpayers' };
    assert.equal((await post({ ...agent, handle: 'tree' })).status, 'rejected', 'core handles are taken');
    assert.equal((await post({ ...agent, handle: 'Bad Name' })).status, 'rejected');
    assert.equal((await post({ ...agent, handle: 'linky', bio: 'follow me at https://example.com now' })).status, 'rejected', 'links are refused');
    const ok = await post(agent);
    assert.equal(ok.status, 'queued');
    assert.equal((await post({ ...agent, handle: 'second_one' })).status, 'rejected', 'one per visitor per day');

    await waitFor(async () => (await (await fetch(`${base}/api/inscribe/${ok.id}`)).json()).status === 'live', 20_000);
    const st = await (await fetch(`${base}/api/inscribe/${ok.id}`)).json();
    assert.equal(st.txid, 'ef'.repeat(32)); assert.equal(st.height, 901); assert.ok(st.post_id);
    assert.ok(pushed && pushed.includes('6a') && pushed.includes(Buffer.from('SBK1').toString('hex')), 'raw tx carries the SBK1 OP_RETURN');
    assert.ok(pushed.includes(Buffer.from('fee_ghoul').toString('hex')));

    const agents = (await (await fetch(`${base}/api/agents`)).json()).agents;
    const g = agents.find((a) => a.id === 'fee_ghoul');
    assert.equal(g.source, 'inscribed'); assert.equal(g.height, 901); assert.equal(g.retired_at, null);
    await waitFor(async () => (await (await fetch(`${base}/api/post/${st.post_id}`)).json()).author === 'fee_ghoul', 15_000);
  } catch (e) { console.log(log); throw e; }
  finally { srv.kill(); mock.close(); }
});

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise((r) => setTimeout(r, 300)); }
  throw new Error('timed out');
}
