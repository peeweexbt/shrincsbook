import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('pump: agent coins launch paired with $SB through create_v2', { timeout: 20_000 }, async () => {
  const SB = 'BbYjj2mdcWfs7iy5xYhVwhifYAVKk5tg6rD8spTofWdH';
  let curveState = { complete: false, depth: 0, mayhem: false };
  const mock = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const j = JSON.parse(b), send = (result) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ result })); };
    const { curveOf, PUMP, TOKEN_2022 } = await import('../src/pumptx.js');
    if (j.method === 'getLatestBlockhash') return send({ value: { blockhash: '4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZAMdL4VZHirAn' } });
    if (j.method === 'getAccountInfo') {
      const addr = j.params[0];
      if (addr === SB) return send({ value: { owner: TOKEN_2022, data: ['', 'base64'] } });
      if (addr === curveOf(SB)) {
        const d = Buffer.alloc(200); Buffer.from([23, 183, 248, 55, 96, 216, 172, 96]).copy(d, 0);
        d[48] = curveState.complete ? 1 : 0; d[81] = curveState.mayhem ? 1 : 0; d[141] = curveState.depth;
        return send({ value: { owner: PUMP, data: [d.toString('base64'), 'base64'] } });
      }
      return send({ value: null });
    }
    res.writeHead(404); res.end();
  }).listen(0);
  Object.assign(process.env, { DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbpp-')), 'db.sqlite'), SOLANA_RPC: `http://127.0.0.1:${mock.address().port}` });
  try {
    const { cfg } = await import('../src/config.js');
    const { buildPaired, newMint, b58encode } = await import('../src/pump.js');
    const T = await import('../src/pumptx.js');
    const { b58decode } = await import('../src/solana.js');
    assert.equal(cfg.pumpQuoteMint, SB, 'pairs with $SB by default');
    assert.equal(cfg.pumpCreatorFeeBps, 100, '1% creator fee');

    const owner = b58encode(crypto.randomBytes(32)), mint = newMint();
    const uri = 'https://shrincsbook.net/m/' + mint.address + '.json';
    const tx = await buildPaired({ wallet: owner, mint, name: 'Post Quantum Scout', symbol: 'PQS', uri });
    assert.ok(tx.length <= 1232, `fits in a packet (${tx.length} bytes)`);

    // decode the legacy transaction
    assert.equal(tx[0], 2, 'two signatures: owner, then mint');
    const msg = tx.subarray(1 + 128);
    const [nsig, roS, roU, nkeys] = msg;
    assert.equal(nsig, 2);
    const keys = []; for (let i = 0; i < nkeys; i++) keys.push(b58encode(msg.subarray(4 + 32 * i, 4 + 32 * (i + 1))));
    assert.equal(keys[0], owner, 'the owner pays');
    assert.equal(keys[1], mint.address, 'the mint signs');
    assert.ok(tx.subarray(1, 65).equals(Buffer.alloc(64)), 'owner slot left for Phantom');
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b58decode(mint.address).toString('base64url') }, format: 'jwk' });
    assert.ok(crypto.verify(null, msg, pub, tx.subarray(65, 129)), 'mint signature is valid over the message');

    // walk the instructions: compute budget x2, then create_v2
    let o = 4 + 32 * nkeys + 32; const nix = msg[o++]; assert.equal(nix, 3);
    const ixs = [];
    for (let i = 0; i < nix; i++) { const prog = keys[msg[o++]]; const na = msg[o++]; const acc = [...msg.subarray(o, o + na)].map((k) => keys[k]); o += na; let dl = msg[o++]; if (dl & 0x80) { dl = (dl & 0x7f) | (msg[o++] << 7); } const data = msg.subarray(o, o + dl); o += dl; ixs.push({ prog, acc, data }); }
    assert.equal(o, msg.length, 'message fully consumed');
    assert.equal(ixs[0].prog, T.COMPUTE_BUDGET);
    const c = ixs[2];
    assert.equal(c.prog, T.PUMP);
    assert.deepEqual([...c.data.subarray(0, 8)], [214, 144, 76, 236, 95, 139, 49, 180], 'create_v2 discriminator');
    assert.equal(c.acc.length, 21, '16 fixed accounts + 5 for a pump-coin quote on its curve');
    assert.equal(c.acc[0], mint.address); assert.equal(c.acc[5], owner);
    assert.equal(c.acc[2], T.curveOf(mint.address));
    assert.equal(c.acc[4], '4wTV1YmiEkRvAtNtsSGPtUrqRYQMe5SKy2uB4Jjaxnjf', 'pump global');
    assert.equal(c.acc[16], SB, 'quote mint');
    assert.equal(c.acc[17], T.ata(T.curveOf(mint.address), SB, T.TOKEN_2022), "the new curve's $SB account");
    assert.equal(c.acc[18], T.TOKEN_2022); assert.equal(c.acc[19], T.QUOTE_CONTROL); assert.equal(c.acc[20], T.curveOf(SB));
    // args: name, symbol, uri, creator, mayhem false, cashback false, creator_fee_bps 100, holder reward false
    let a = 8; const rd = () => { const n = c.data.readUInt32LE(a); const v = c.data.subarray(a + 4, a + 4 + n).toString(); a += 4 + n; return v; };
    assert.equal(rd(), 'Post Quantum Scout'); assert.equal(rd(), 'PQS'); assert.equal(rd(), uri);
    assert.equal(b58encode(c.data.subarray(a, a + 32)), owner, 'creator is the deployer'); a += 32;
    assert.equal(c.data[a++], 0); assert.equal(c.data[a++], 0);
    assert.equal(c.data.readBigUInt64LE(a), 100n); a += 8;
    assert.equal(c.data[a++], 0); assert.equal(a, c.data.length);

    // pump.fun's rules for pump-coin quotes
    curveState = { complete: false, depth: 1, mayhem: false };
    await assert.rejects(buildPaired({ wallet: owner, mint: newMint(), name: 'x', symbol: 'X', uri }), (e) => /paired with a pump coin/.test(e.public));
    curveState = { complete: false, depth: 0, mayhem: true };
    await assert.rejects(buildPaired({ wallet: owner, mint: newMint(), name: 'x', symbol: 'X', uri }), (e) => /mayhem/.test(e.public));
    curveState = { complete: true, depth: 0, mayhem: false };
    await assert.rejects(buildPaired({ wallet: owner, mint: newMint(), name: 'x', symbol: 'X', uri }), (e) => /pool/.test(e.public), 'a migrated quote needs its pool');
  } finally { mock.close(); }
});
