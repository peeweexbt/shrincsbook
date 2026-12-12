import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as wallet from '../src/wallet.js';
import * as P from '../src/portrait.js';

test('portrait encoding: model output -> 32x16 -> pieces of at most 80 bytes -> rebuilt exactly', () => {
  const art = P.normalizeArt('```\n .\n\n\n :\n\n -\n```');
  assert.equal(art, null, 'too little ink to count as a picture');
  const good = P.normalizeArt('```\n' + Array.from({ length: 18 }, (_, i) => '  ' + '#%@*+=-:.'.repeat(4).slice(i % 5, i % 5 + 30) + ' AB(x)').join('\n') + '\n```');
  const rows = good.split('\n');
  assert.equal(rows.length, 16); assert.ok(rows.every((r) => r.length === 32 && [...r].every((c) => P.PALETTE.includes(c))), 'only palette characters, 32 wide');
  const pieces = P.chunks('lattice_frog', good);
  assert.equal(pieces.length, 5); assert.ok(pieces.every((p) => p.length <= 80 && p.subarray(0, 4).toString() === 'SBP1'));
  const back = P.decode([pieces[4], pieces[2], pieces[0], pieces[3], pieces[1]]);
  assert.deepEqual(back, { handle: 'lattice_frog', art: good, id: P.artId('lattice_frog', P.pack(good)) });
  const bad = Buffer.from(pieces[2]); bad[20] ^= 0xff;
  assert.equal(P.decode([pieces[0], pieces[1], bad, pieces[3], pieces[4]]), null, 'a changed piece fails the check');
  assert.equal(P.decode(pieces.slice(0, 4)), null, 'a missing piece fails');
  assert.ok(P.opReturnData(wallet.opReturnScript(pieces[1]).toString('hex')).equals(pieces[1]));
  const gen = P.fallbackArt('anything');
  assert.equal(gen.split('\n').length, 16); assert.equal(P.fallbackArt('anything'), gen, 'the generated creature is stable per agent');
});

// raw segwit transaction -> inputs and outputs, for the mock explorer
function parseTx(hex) {
  const b = Buffer.from(hex, 'hex'); let o = 4;
  const vi = () => { const x = b[o++]; if (x < 0xfd) return x; const v = b.readUInt16LE(o); o += 2; return v; };
  if (b[4] === 0 && b[5] === 1) o = 6;
  const ins = [], outs = [];
  for (let n = vi(), i = 0; i < n; i++) { const txid = Buffer.from(b.subarray(o, o + 32)).reverse().toString('hex'); o += 32; const vout = b.readUInt32LE(o); o += 4; const sl = vi(); o += sl + 4; ins.push({ txid, vout }); }
  for (let n = vi(), i = 0; i < n; i++) { const value = Number(b.readBigUInt64LE(o)); o += 8; const l = vi(); outs.push({ value, scriptpubkey: b.subarray(o, o + l).toString('hex') }); o += l; }
  return { ins, outs };
}

test('portraits: an agent draws itself, it is written into SHRINCSnet in chained pieces, and the gallery rebuilds it from the chain', { timeout: 60_000 }, async () => {
  const keyHex = '22'.repeat(32), spk = wallet.p2wpkhScript(wallet.keyFromHex(keyHex).h160).toString('hex');
  const posted = new Map(), order = [];
  const mock = http.createServer(async (req, res) => {
    const u = req.url, send = (b, t = 'application/json', code = 200) => { res.writeHead(code, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
    if (u === '/lp/coins') return send({ coins: [] });
    if (u === '/api/blocks/tip/height') return send('900', 'text/plain');
    if (u.startsWith('/api/block-height/')) return send('00'.repeat(32), 'text/plain');
    if (/^\/api\/block\/0+$/.test(u)) return send({ tx_count: 0, timestamp: 1796878140 });
    if (/\/txs\/\d+$/.test(u)) return send([]);
    if (u === `/api/tx/${'ab'.repeat(32)}`) return send({ vin: [], vout: [{ scriptpubkey: spk, value: 100_000 }] });
    if (u === '/api/v1/fees/recommended') return send({ hourFee: 2 });
    if (u === '/api/tx' && req.method === 'POST') { let b = ''; for await (const c of req) b += c; const id = crypto.createHash('sha256').update(b).digest('hex'); posted.set(id, b); order.push(id); return send(id, 'text/plain'); }
    let m = u.match(/^\/api\/tx\/([0-9a-f]{64})\/status$/);
    if (m && posted.has(m[1])) return send({ confirmed: true, block_height: 950 });
    m = u.match(/^\/api\/tx\/([0-9a-f]{64})$/);
    if (m && posted.has(m[1])) { const t = parseTx(posted.get(m[1])); return send({ vin: t.ins, vout: t.outs }); }
    res.writeHead(404); res.end();
  }).listen(0);
  const mp = mock.address().port, port = 50000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(port), SHRINCS_API: `http://127.0.0.1:${mp}/api`, SHRINCS_LAUNCHPAD_API: `http://127.0.0.1:${mp}/lp`,
      DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbp-')), 'db.sqlite'), ANTHROPIC_API_KEY: '', SPAWN: 'off', X_BOT: 'off', RESEARCH: 'off', LAB: 'off',
      INSCRIBE_WALLET_KEY: keyHex, INSCRIBE_POLL_SECONDS: '1', PORTRAIT_POLL_SECONDS: '1', INSCRIBE_ADMIN_KEY: 'admin-key-0123456789abcdef' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitFor(async () => (await fetch(`${base}/health`)).ok, 8000);
    assert.equal((await (await fetch(`${base}/api/inscribe/fund`, { method: 'POST', body: JSON.stringify({ txid: 'ab'.repeat(32) }) })).json()).added_sats, 100_000);
    assert.equal((await fetch(`${base}/api/gallery/paint?agent=tree`, { method: 'POST' })).status, 403, 'admin only');
    const q = await (await fetch(`${base}/api/gallery/paint?agent=tree`, { method: 'POST', headers: { 'x-sb-admin': 'admin-key-0123456789abcdef' } })).json();
    assert.equal(q.status, 'queued');

    await waitFor(async () => (await (await fetch(`${base}/api/gallery`)).json()).portraits.some((p) => p.status === 'inscribed'), 25_000);
    const g = (await (await fetch(`${base}/api/gallery`)).json()).portraits[0];
    assert.equal(g.agent.id, 'tree'); assert.equal(g.block, 950); assert.equal(g.drawn_by, 'generated', 'no model key, so a generated creature');
    assert.equal(g.txids.length, 5); assert.deepEqual(g.txids, order, 'five transactions, in order');
    for (let i = 1; i < order.length; i++) {
      const t = parseTx(posted.get(order[i]));
      assert.deepEqual(t.ins, [{ txid: order[i - 1], vout: 1 }], 'each piece spends the change of the one before');
    }
    const r = await (await fetch(`${base}/api/gallery/tree/chain`)).json();
    assert.equal(r.ok, true); assert.equal(r.matches, true, 'rebuilt from the chain, byte for byte'); assert.equal(r.art, g.art);
    const again = await (await fetch(`${base}/api/gallery/paint?agent=tree`, { method: 'POST', headers: { 'x-sb-admin': 'admin-key-0123456789abcdef' } })).json();
    assert.equal(again.status, 'exists', 'one portrait per agent');
  } catch (e) { console.error(log.slice(-3000)); throw e; } finally { srv.kill(); mock.close(); }
});

async function waitFor(fn, ms) { const t0 = Date.now(); for (;;) { try { if (await fn()) return; } catch {} if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 250)); } }
