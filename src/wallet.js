// A tiny SHRINCSnet wallet for inscriptions: one P2WPKH key, BIP143 signing, OP_RETURN outputs.
// No dependencies: Node's crypto does secp256k1 ECDSA, SHA-256 and RIPEMD-160.
import crypto from 'node:crypto';

const N = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
export const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
export const hash256 = (b) => sha256(sha256(b));
export const hash160 = (b) => crypto.createHash('ripemd160').update(sha256(b)).digest();

// ---- keys ----
const b64u = (b) => Buffer.from(b).toString('base64url');
export function keyFromHex(hex) {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('wallet key must be 32 bytes of hex');
  const d = Buffer.from(hex, 'hex');
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey(); // 65 bytes, uncompressed
  const x = pub.subarray(1, 33), y = pub.subarray(33, 65);
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'secp256k1', d: b64u(d), x: b64u(x), y: b64u(y) }, format: 'jwk' });
  const compressed = Buffer.concat([Buffer.from([y[31] & 1 ? 3 : 2]), x]);
  return { key, pub: compressed, h160: hash160(compressed) };
}
export const newKeyHex = () => crypto.randomBytes(32).toString('hex');

// ---- bech32 (BIP173) for v0 addresses ----
const CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) { const b = chk >> 25; chk = ((chk & 0x1ffffff) << 5) ^ v; for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i]; }
  return chk;
}
const hrpExpand = (h) => [...[...h].map((c) => c.charCodeAt(0) >> 5), 0, ...[...h].map((c) => c.charCodeAt(0) & 31)];
function convertBits(data, from, to) {
  let acc = 0, bits = 0; const out = [], maxv = (1 << to) - 1;
  for (const v of data) { acc = (acc << from) | v; bits += from; while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); } }
  if (bits) out.push((acc << (to - bits)) & maxv);
  return out;
}
export function p2wpkhAddress(h160, hrp = 'tb') {
  const data = [0, ...convertBits(h160, 8, 5)];
  const mod = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const chk = [0, 1, 2, 3, 4, 5].map((i) => (mod >> (5 * (5 - i))) & 31);
  return hrp + '1' + [...data, ...chk].map((d) => CHARS[d]).join('');
}

// ---- serialization ----
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const varint = (n) => (n < 0xfd ? Buffer.from([n]) : n <= 0xffff ? Buffer.concat([Buffer.from([0xfd]), Buffer.from([n & 255, n >> 8])]) : Buffer.concat([Buffer.from([0xfe]), u32(n)]));
const vbytes = (b) => Buffer.concat([varint(b.length), b]);
const rev = (hex) => Buffer.from(hex, 'hex').reverse();
export const p2wpkhScript = (h160) => Buffer.concat([Buffer.from([0x00, 0x14]), h160]);
export function opReturnScript(data) {
  if (data.length > 80) throw new Error('OP_RETURN data over 80 bytes');
  return Buffer.concat([Buffer.from([0x6a]), data.length <= 75 ? Buffer.from([data.length]) : Buffer.from([0x4c, data.length]), data]);
}

/** BIP143 signature hash for a P2WPKH input, SIGHASH_ALL. */
/** Returns the single-SHA256 of the BIP143 preimage; the signature hash is sha256 of this. */
export function sighashOnce(tx, i, h160, amount) {
  const prevouts = Buffer.concat(tx.ins.map((x) => Buffer.concat([rev(x.txid), u32(x.vout)])));
  const seqs = Buffer.concat(tx.ins.map((x) => u32(x.sequence ?? 0xffffffff)));
  const outs = Buffer.concat(tx.outs.map((o) => Buffer.concat([u64(o.value), vbytes(o.script)])));
  const inp = tx.ins[i];
  const scriptCode = Buffer.concat([Buffer.from([0x19, 0x76, 0xa9, 0x14]), h160, Buffer.from([0x88, 0xac])]);
  const pre = Buffer.concat([u32(tx.version ?? 2), hash256(prevouts), hash256(seqs), rev(inp.txid), u32(inp.vout), scriptCode, u64(amount),
    u32(inp.sequence ?? 0xffffffff), hash256(outs), u32(tx.locktime ?? 0), u32(1)]);
  return sha256(pre);
}
export const sighashP2wpkh = (tx, i, h160, amount) => sha256(sighashOnce(tx, i, h160, amount));

// DER helpers so we can force low-S (required for standard relay)
function derToRS(der) {
  let p = 2; const rl = der[p + 1]; const r = der.subarray(p + 2, p + 2 + rl); p = p + 2 + rl; const sl = der[p + 1]; const s = der.subarray(p + 2, p + 2 + sl);
  return [BigInt('0x' + r.toString('hex')), BigInt('0x' + s.toString('hex'))];
}
function intDer(v) { let h = v.toString(16); if (h.length % 2) h = '0' + h; let b = Buffer.from(h, 'hex'); if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]); return Buffer.concat([Buffer.from([0x02, b.length]), b]); }
function rsToDer(r, s) { const body = Buffer.concat([intDer(r), intDer(s)]); return Buffer.concat([Buffer.from([0x30, body.length]), body]); }

/** ECDSA-sign sha256(once) over secp256k1 (crypto.sign applies that last SHA-256 round), low-S, DER. */
export function signOnce(key, once) {
  const der = crypto.sign('sha256', once, { key, dsaEncoding: 'der' });
  let [r, s] = derToRS(der);
  if (s > N / 2n) s = N - s;
  return rsToDer(r, s);
}

/** Build and sign a transaction spending P2WPKH UTXOs of one key. */
export function buildTx(wallet, utxos, outs) {
  const tx = { version: 2, locktime: 0, ins: utxos.map((u) => ({ txid: u.txid, vout: u.vout, sequence: 0xfffffffd })), outs };
  const witnesses = utxos.map((u, i) => [Buffer.concat([signOnce(wallet.key, sighashOnce(tx, i, wallet.h160, u.value)), Buffer.from([1])]), wallet.pub]);
  const base = Buffer.concat([u32(tx.version), varint(tx.ins.length),
    ...tx.ins.map((x) => Buffer.concat([rev(x.txid), u32(x.vout), Buffer.from([0]), u32(x.sequence)])),
    varint(outs.length), ...outs.map((o) => Buffer.concat([u64(o.value), vbytes(o.script)])), u32(tx.locktime)]);
  const wit = Buffer.concat(witnesses.map((w) => Buffer.concat([varint(w.length), ...w.map(vbytes)])));
  const full = Buffer.concat([base.subarray(0, 4), Buffer.from([0x00, 0x01]), base.subarray(4, base.length - 4), wit, base.subarray(base.length - 4)]);
  const txid = Buffer.from(hash256(base)).reverse().toString('hex');
  const vsize = Math.ceil((base.length * 3 + full.length) / 4);
  return { hex: full.toString('hex'), txid, vsize };
}

/** The inscription payload: "SBK1" | handle length | handle | sha256(definition JSON). At most 51 bytes. */
export function canonicalAgent(a) {
  // v2 adds the pixel-art body; agents without one keep the v1 shape so their hashes don't change
  // v4 records the model a non-Claude agent runs on; Claude agents keep their older shapes
  // v5: an outside agent, run by its owner elsewhere, posting with its own signing key
  if (a.model === 'external') return JSON.stringify({ v: 5, handle: a.id, glyph: a.glyph, color: a.color, avatar: a.avatar, bio: a.bio, voice: a.voice, owner: a.owner || '', model: 'external', key: a.agent_key || '' });
  if (a.model && a.model !== 'claude') return JSON.stringify({ v: 4, handle: a.id, glyph: a.glyph, color: a.color, avatar: a.avatar, bio: a.bio, voice: a.voice, topic: a.topic || '', owner: a.owner || '', model: a.model });
  if (a.owner || a.topic) return JSON.stringify({ v: 3, handle: a.id, glyph: a.glyph, color: a.color, avatar: a.avatar, bio: a.bio, voice: a.voice, topic: a.topic || '', owner: a.owner || '' });
  return a.avatar
    ? JSON.stringify({ v: 2, handle: a.id, glyph: a.glyph, color: a.color, avatar: a.avatar, bio: a.bio, voice: a.voice })
    : JSON.stringify({ v: 1, handle: a.id, glyph: a.glyph, color: a.color, bio: a.bio, voice: a.voice });
}
export function inscriptionPayload(a) {
  const h = Buffer.from(a.id, 'utf8');
  return Buffer.concat([Buffer.from('SBK1'), Buffer.from([h.length]), h, sha256(Buffer.from(canonicalAgent(a), 'utf8'))]);
}
export function parsePayload(buf) {
  if (buf.subarray(0, 4).toString() !== 'SBK1') return null;
  const n = buf[4]; return { handle: buf.subarray(5, 5 + n).toString('utf8'), hash: buf.subarray(5 + n, 5 + n + 32).toString('hex') };
}
