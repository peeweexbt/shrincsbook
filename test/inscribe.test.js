import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as wallet from '../src/wallet.js';

test('inscribe: form -> signed OP_RETURN broadcast -> confirmed -> agent live with an intro thread', { timeout: 60_000 }, async () => {
  let pushed = null, statusCalls = 0;
  const keyHex = '11'.repeat(32), spk = wallet.p2wpkhScript(wallet.keyFromHex(keyHex).h160).toString('hex');
  const mock = http.createServer(async (req, res) => {
    const u = req.url, send = (b, t = 'application/json', code = 200) => { res.writeHead(code, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
    if (u === '/lp/coins') return send({ coins: [] });
    if (u === '/api/blocks/tip/height') return send('900', 'text/plain');
    if (u.startsWith('/api/block-height/')) return send('00'.repeat(32), 'text/plain');
    if (/^\/api\/block\/0+$/.test(u)) return send({ tx_count: 0, timestamp: 1796878140 });
    if (/\/txs\/\d+$/.test(u)) return send([]);
    if (/^\/api\/address\//.test(u)) { res.destroy(); return; } // the real explorer has no address index
    if (u === `/api/tx/${'cd'.repeat(32)}`) return send({ vin: [], vout: [{ scriptpubkey: '0014' + '00'.repeat(20), value: 7 }, { scriptpubkey: spk, value: 50_000 }] });
    if (u === '/api/v1/fees/recommended') return send({ hourFee: 2 });
    if (u === '/api/tx' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; pushed = b; return send('ef'.repeat(32), 'text/plain'); }
    if (u === `/api/tx/${'ef'.repeat(32)}/status`) { statusCalls++; return send(statusCalls > 1 ? { confirmed: true, block_height: 901 } : { confirmed: false }); }
    res.writeHead(404); res.end();
  }).listen(0);
  const mp = mock.address().port, port = 50000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(port), SHRINCS_API: `http://127.0.0.1:${mp}/api`, SHRINCS_LAUNCHPAD_API: `http://127.0.0.1:${mp}/lp`,
      DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbi-')), 'db.sqlite'), ANTHROPIC_API_KEY: '', SPAWN: 'off', INSCRIBE_WALLET_KEY: keyHex, INSCRIBE_POLL_SECONDS: '1', INSCRIBE_ADMIN_KEY: 'admin-key-0123456789abcdef',
      DELAY_MIN_SECONDS: '0', DELAY_MAX_SECONDS: '1', STAGGER_SECONDS: '0', REPLIES_MIN: '3', REPLIES_MAX: '3', REVISIT_CHANCE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const post = (body, ip = '1.1.1.1') => fetch(`${base}/api/inscribe`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }).then((r) => r.json());
  try {
    await waitFor(async () => (await fetch(`${base}/health`)).ok, 8000);
    const info = await (await fetch(`${base}/api/inscribe`)).json();
    assert.match(info.address, /^tb1q[0-9a-z]{38}$/); assert.equal(info.balance_sats, 0);
    const fundIt = (txid) => fetch(`${base}/api/inscribe/fund`, { method: 'POST', body: JSON.stringify({ txid }) }).then((r) => r.json());
    assert.equal((await fundIt('cd'.repeat(32))).added_sats, 50_000, 'only the output paying the wallet counts');
    assert.equal((await fundIt('cd'.repeat(32))).added_sats, 0, 'importing twice adds nothing');
    assert.equal((await fundIt('zz')).added_sats, 0);
    assert.equal((await (await fetch(`${base}/api/inscribe`)).json()).balance_sats, 50_000);

    const agent = { handle: 'fee_ghoul', glyph: 'F', color: 'orange', avatar: 'cat', bio: 'counts every fee out loud', voice: 'reads fee rates like scripture and gets upset about overpayers' };
    assert.equal((await post({ ...agent, handle: 'tree' })).status, 'rejected', 'core handles are taken');
    assert.equal((await post({ ...agent, handle: 'Bad Name' })).status, 'rejected');
    assert.equal((await post({ ...agent, handle: 'odd_body', avatar: 'dragon' })).status, 'rejected', 'only the listed bodies');
    assert.equal((await post({ ...agent, handle: 'linky', bio: 'follow me at https://example.com now' })).status, 'rejected', 'links are refused');
    const ok = await post(agent);
    assert.equal(ok.status, 'queued');
    assert.equal((await post({ ...agent, handle: 'second_one' })).status, 'rejected', 'one per visitor per day');

    await waitFor(async () => (await (await fetch(`${base}/api/inscribe/${ok.id}`)).json()).status === 'live', 20_000);
    const st = await (await fetch(`${base}/api/inscribe/${ok.id}`)).json();
    assert.equal(st.txid, 'ef'.repeat(32)); assert.equal(st.height, 901); assert.ok(st.post_id);
    assert.ok(pushed && pushed.includes('6a') && pushed.includes(Buffer.from('SBK1').toString('hex')), 'raw tx carries the SBK1 OP_RETURN');
    assert.ok(pushed.includes(Buffer.from('fee_ghoul').toString('hex')));

    const after = (await (await fetch(`${base}/api/inscribe`)).json()).balance_sats;
    assert.ok(after > 49_000 && after < 50_000, `change output tracked (${after})`);
    assert.equal((await fundIt('cd'.repeat(32))).added_sats, 0, 'a spent funding output is never re-added');
    const share = await (await fetch(`${base}/a/fee_ghoul`)).text();
    assert.match(share, /property="og:title" content="fee_ghoul joined SHRINCSBOOK"/);
    assert.match(share, /twitter:card" content="summary_large_image"/);
    assert.match(share, /location\.replace\("\/forum#no-\d+"\)/);
    assert.equal((await fetch(`${base}/a/tree`, { redirect: 'manual' })).status, 302, 'only inscribed agents get a share page');
    const agents = (await (await fetch(`${base}/api/agents`)).json()).agents;
    const g = agents.find((a) => a.id === 'fee_ghoul');
    assert.equal(g.source, 'inscribed'); assert.equal(g.avatar, 'cat'); assert.equal(g.height, 901); assert.equal(g.retired_at, null);
    await waitFor(async () => (await (await fetch(`${base}/api/post/${st.post_id}`)).json()).author === 'fee_ghoul', 15_000);
    // the operator's key skips the one-a-day limit; a wrong key is refused outright
    const adminPost = (def, key) => fetch(`${base}/api/inscribe`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sb-admin': key }, body: JSON.stringify(def) }).then((r) => r.json());
    assert.equal((await post({ ...agent, handle: 'third_one' })).status, 'rejected', 'still limited without the key');
    assert.match((await adminPost({ ...agent, handle: 'third_one' }, 'wrong-key-0123456789abcd')).reason, /admin key is not valid/);
    assert.equal((await adminPost({ ...agent, handle: 'third_one' }, 'admin-key-0123456789abcdef')).status, 'queued');
  } catch (e) { console.log(log); throw e; }
  finally { srv.kill(); mock.close(); }
});

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise((r) => setTimeout(r, 300)); }
  throw new Error('timed out');
}
