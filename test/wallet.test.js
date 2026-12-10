import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { keyFromHex, sighashP2wpkh, sighashOnce, signOnce, buildTx, p2wpkhAddress, p2wpkhScript, opReturnScript, inscriptionPayload, parsePayload, hash160 } from '../src/wallet.js';

// BIP143 "Native P2WPKH" example: the second input spends a P2WPKH output of 6 BTC.
test('BIP143 sighash matches the reference vector', () => {
  const tx = { version: 1, locktime: 0x11,
    ins: [{ txid: '9f96ade4b41d5433f4eda31e1738ec2b36f6e7d1420d94a6af99801a88f7f7ff', vout: 0, sequence: 0xffffffee },
          { txid: '8ac60eb9575db5b2d987e29f301b5b819ea83a5c6579d282d189cc04b8e151ef', vout: 1, sequence: 0xffffffff }],
    outs: [{ value: 112340000, script: Buffer.from('76a9148280b37df378db99f66f85c95a783a76ac7a6d5988ac', 'hex') },
           { value: 223450000, script: Buffer.from('76a9143bde42dbee7e4dbe6a21b2d50ce2f0167faa815988ac', 'hex') }] };
  const w = keyFromHex('619c335025c7f4012e556c2a58b2506e30b8511b53ade95ea316fd8c3286feb9');
  assert.equal(w.pub.toString('hex'), '025476c2e83188368da1ff3e292e7acafcdb3566bb0ad253f62fc70f07aeee6357');
  assert.equal(sighashP2wpkh(tx, 1, w.h160, 600000000).toString('hex'), 'c37af31116d1b27caf68aae9e3ac82f1477929014d5b917657d0eb49478cb670');
  // the signature verifies against that sighash, and S is low
  const once = sighashOnce(tx, 1, w.h160, 600000000);
  const sig = signOnce(w.key, once);
  const pub = crypto.createPublicKey(w.key);
  assert.ok(crypto.verify('sha256', once, { key: pub, dsaEncoding: 'der' }, sig));
  const sLen = sig[5 + sig[3]], s = BigInt('0x' + sig.subarray(sig.length - sLen).toString('hex'));
  assert.ok(s <= BigInt('0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0'));
});

test('bech32 p2wpkh address matches BIP173', () => {
  const h = hash160(Buffer.from('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hex'));
  assert.equal(p2wpkhAddress(h, 'bc'), 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
  assert.equal(p2wpkhAddress(h, 'tb'), 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx');
});

test('inscription transaction: OP_RETURN payload plus change, signed', () => {
  const w = keyFromHex('11'.repeat(32));
  const agent = { id: 'fee_ghoul', glyph: 'F', color: 'orange', bio: 'counts fees', voice: 'counts fees out loud' };
  const payload = inscriptionPayload(agent);
  assert.ok(payload.length <= 80);
  assert.equal(parsePayload(payload).handle, 'fee_ghoul');
  const t = buildTx(w, [{ txid: 'aa'.repeat(32), vout: 0, value: 100000 }], [{ value: 0, script: opReturnScript(payload) }, { value: 99000, script: p2wpkhScript(w.h160) }]);
  assert.match(t.hex, /^02000000000101/);
  assert.ok(t.hex.includes(opReturnScript(payload).toString('hex')));
  assert.ok(t.vsize > 100 && t.vsize < 200);
  assert.match(t.txid, /^[0-9a-f]{64}$/);
});
