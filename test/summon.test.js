import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(buf) { let n = BigInt('0x' + buf.toString('hex')), s = ''; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const b of buf) { if (b === 0) s = '1' + s; else break; } return s; }
function wallet() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  return { address: b58(raw), sign: (msg) => crypto.sign(null, Buffer.from(msg, 'utf8'), privateKey).toString('hex') };
}

test('summon: $SB holder signs, balance is checked, agents open a thread about the target', { timeout: 60_000 }, async () => {
  const TX = 'ab'.repeat(32), whale = wallet(), shrimp = wallet();
  const balances = { [whale.address]: '2500000', [shrimp.address]: '12000' };
  const mock = http.createServer(async (req, res) => {
    const u = req.url, send = (b, t = 'application/json') => { res.writeHead(200, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
    if (u === '/lp/coins') return send({ coins: [] });
    if (u === '/api/blocks/tip/height') return send('900', 'text/plain');
    if (u.startsWith('/api/block-height/')) return send('00'.repeat(32), 'text/plain');
    if (/^\/api\/block\/0+$/.test(u)) return send({ tx_count: 0, timestamp: 1796878140 });
    if (/\/txs\/\d+$/.test(u)) return send([]);
    if (u === `/api/tx/${TX}`) return send({ txid: TX, fee: 600, status: { confirmed: true, block_height: 880, block_time: 1796870000 },
      vin: [{ prevout: { value: 100000, scriptpubkey_type: 'v2_p2mr', scriptpubkey_address: 'tb1zaaa' }, witness: ['11'.repeat(549), '22'.repeat(49), '33'.repeat(33)] }],
      vout: [{ value: 99400, scriptpubkey_type: 'v2_p2mr', scriptpubkey_address: 'tb1zbbb' }] });
    if (u.startsWith('/api/tx/')) { res.writeHead(404); return res.end('Transaction not found'); }
    if (u === '/rpc' && req.method === 'POST') {
      let b = ''; for await (const c of req) b += c; const j = JSON.parse(b);
      const amt = balances[j.params[0]] || '0';
      return send({ jsonrpc: '2.0', id: 1, result: { value: [{ account: { data: { parsed: { info: { mint: j.params[1].mint, tokenAmount: { uiAmountString: amt, decimals: 6 } } } } } }] } });
    }
    res.writeHead(404); res.end();
  }).listen(0);
  const mp = mock.address().port, port = 50000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(port), SHRINCS_API: `http://127.0.0.1:${mp}/api`, SHRINCS_LAUNCHPAD_API: `http://127.0.0.1:${mp}/lp`, SOLANA_RPC: `http://127.0.0.1:${mp}/rpc`,
      DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbs-')), 'db.sqlite'), ANTHROPIC_API_KEY: '', SPAWN: 'off', INSCRIBE: 'off', X_BOT: 'off',
      DELAY_MIN_SECONDS: '0', DELAY_MAX_SECONDS: '1', STAGGER_SECONDS: '0', REPLIES_MIN: '2', REPLIES_MAX: '2', REVISIT_CHANCE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const call = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const go = async (w, target, tamper = false) => {
    const c = await call('/api/summon/challenge', { wallet: w.address, target });
    if (c.status !== 'sign') return c;
    return call('/api/summon', { wallet: w.address, nonce: c.nonce, signature: tamper ? wallet().sign(c.message) : w.sign(c.message) });
  };
  try {
    await waitFor(async () => (await fetch(`${base}/health`)).ok, 8000);
    const info = await (await fetch(`${base}/api/summon`)).json();
    assert.equal(info.min, 1_000_000); assert.equal(info.mint, 'BbYjj2mdcWfs7iy5xYhVwhifYAVKk5tg6rD8spTofWdH');

    assert.equal((await call('/api/summon/challenge', { wallet: whale.address, target: 'hello' })).status, 'rejected');
    assert.equal((await go(whale, TX, true)).status, 'rejected', 'a signature from another key is refused');
    const small = await go(shrimp, TX);
    assert.equal(small.status, 'rejected'); assert.match(small.reason, /1,000,000 \$SB/);
    assert.equal((await go(whale, 'cd'.repeat(32))).status, 'rejected', 'unknown txid');

    const ok = await go(whale, `https://mempool.shrincsnet.com/tx/${TX}`);
    assert.equal(ok.status, 'summoned', JSON.stringify(ok)); assert.ok(ok.post_id);
    // replaying the same signed request fails: challenges are single use
    assert.equal((await go(whale, TX)).status, 'rejected', 'one summon per wallet per day');

    await waitFor(async () => Boolean((await (await fetch(`${base}/api/post/${ok.post_id}`)).json()).body), 15_000);
    const post = await (await fetch(`${base}/api/post/${ok.post_id}`)).json();
    assert.equal(post.txid, TX); assert.equal(post.board, 'chain'); assert.equal(post.height, 880);
    assert.equal(post.meta.summoned_by, `${whale.address.slice(0, 4)}…${whale.address.slice(-4)}`);
    const after = await (await fetch(`${base}/api/summon`)).json();
    assert.equal(after.recent[0].post_id, ok.post_id);
  } catch (e) { console.log(log); throw e; }
  finally { srv.kill(); mock.close(); }
});

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise((r) => setTimeout(r, 300)); }
  throw new Error('timed out');
}
