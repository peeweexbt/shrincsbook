// Build a pump.fun create_v2 transaction whose quote is another pump coin ($SB), with no dependencies.
// Layout from pump.fun's public docs: docs/instructions/COIN_CREATION.md, CREATE_WITH_PUMP_COIN_QUOTE.md and idl/pump.json.
import crypto from 'node:crypto';
import { b58decode } from './solana.js';

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function b58(buf) {
  let n = BigInt('0x' + (Buffer.from(buf).toString('hex') || '0')), s = '';
  while (n > 0n) { s = ALPHA[Number(n % 58n)] + s; n /= 58n; }
  for (const b of buf) { if (b === 0) s = '1' + s; else break; }
  return s;
}
const key = (a) => { const k = typeof a === 'string' ? b58decode(a) : Buffer.from(a); if (!k || k.length !== 32) throw new Error(`bad address ${a}`); return k; };

export const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
export const PUMP_SWAP = 'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA';
export const MAYHEM = 'MAyhSmzXzV1pTf7LsNkrNwkWKTo4ougAJ1PPg47MD4e';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
export const SYSTEM = '11111111111111111111111111111111';
export const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const QUOTE_CONTROL = '6z6GDdfb2AjR9ZhJmAUQ5cipJCVxQvLJhB2H8mCwTFBP';
const CREATE_V2 = Buffer.from([214, 144, 76, 236, 95, 139, 49, 180]);
const CURVE_DISC = Buffer.from([23, 183, 248, 55, 96, 216, 172, 96]);

// ---- ed25519: is a 32-byte string a point on the curve? (program-derived addresses must not be) ----
const P = 2n ** 255n - 19n;
const mod = (a) => ((a % P) + P) % P;
const pow = (b, e) => { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r; };
const D = mod(-121665n * pow(121666n, P - 2n));
export function onCurve(bytes) {
  const b = Buffer.from(bytes);
  const sign = b[31] >> 7; b[31] &= 0x7f;
  const y = BigInt('0x' + Buffer.from(b).reverse().toString('hex'));
  if (y >= P) return false;
  const y2 = y * y % P, u = mod(y2 - 1n), v = mod(D * y2 + 1n);
  const x2 = u * pow(v, P - 2n) % P;
  if (x2 === 0n) return sign === 0;
  return pow(x2, (P - 1n) / 2n) === 1n; // x² must be a square
}

/** Solana's findProgramAddress. */
export function pda(seeds, program) {
  const prog = key(program);
  for (let bump = 255; bump >= 0; bump--) {
    const h = crypto.createHash('sha256');
    for (const s of seeds) h.update(typeof s === 'string' ? Buffer.from(s) : s);
    h.update(Buffer.from([bump])); h.update(prog); h.update(Buffer.from('ProgramDerivedAddress'));
    const out = h.digest();
    if (!onCurve(out)) return b58(out);
  }
  throw new Error('no program address');
}
export const ata = (owner, mint, tokenProgram) => pda([key(owner), key(tokenProgram), key(mint)], ATA_PROGRAM);

// ---- the pump.fun accounts ----
export const curveOf = (mint) => pda(['bonding-curve', key(mint)], PUMP);

/** Read a bonding curve account (layout from the IDL's BondingCurve). */
export function parseCurve(data) {
  const b = Buffer.from(data);
  if (b.length < 142 || !b.subarray(0, 8).equals(CURVE_DISC)) return null;
  const u64 = (o) => b.readBigUInt64LE(o);
  return {
    virtual_token_reserves: u64(8), virtual_quote_reserves: u64(16), real_token_reserves: u64(24), real_quote_reserves: u64(32), token_total_supply: u64(40),
    complete: b[48] === 1, creator: b58(b.subarray(49, 81)), is_mayhem_mode: b[81] === 1, is_cashback_coin: b[82] === 1,
    quote_mint: b58(b.subarray(83, 115)), creator_fee_bps: u64(115), can_edit_creator_fee: b[123] === 1, is_holder_reward: b[124] === 1, depth: b[141],
  };
}

const str = (s) => { const v = Buffer.from(s, 'utf8'); const l = Buffer.alloc(4); l.writeUInt32LE(v.length); return Buffer.concat([l, v]); };
const u64le = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

/** create_v2's data: name, symbol, uri, creator, is_mayhem_mode, is_cashback_enabled, creator_fee_bps, is_holder_reward. */
export function createV2Data({ name, symbol, uri, creator, creatorFeeBps = 0, holderReward = false }) {
  if (Buffer.byteLength(name) > 32 || Buffer.byteLength(symbol) > 13 || Buffer.byteLength(uri) > 200) throw new Error('name, symbol or uri too long');
  return Buffer.concat([CREATE_V2, str(name), str(symbol), str(uri), key(creator), Buffer.from([0]), Buffer.from([0]), u64le(creatorFeeBps), Buffer.from([holderReward ? 1 : 0])]);
}

/**
 * The create_v2 instruction for `mint`, paid by `user`, paired with the pump coin `quote`.
 * quote = { mint, tokenProgram, migrated, pool?: { pool, base, quote } }
 */
export function createV2Ix({ mint, user, name, symbol, uri, creatorFeeBps, quote }) {
  const curve = curveOf(mint);
  const mayhemVault = pda(['sol-vault'], MAYHEM);
  const k = (pubkey, writable = false, signer = false) => ({ pubkey, writable, signer });
  const keys = [
    k(mint, true, true),
    k(pda(['mint-authority'], PUMP)),
    k(curve, true),
    k(ata(curve, mint, TOKEN_2022), true),
    k(pda(['global'], PUMP)),
    k(user, true, true),
    k(SYSTEM),
    k(TOKEN_2022),
    k(ATA_PROGRAM),
    k(MAYHEM, true),
    k(pda(['global-params'], MAYHEM)),
    k(mayhemVault, true),
    k(pda(['mayhem-state', key(mint)], MAYHEM), true),
    k(ata(mayhemVault, mint, TOKEN_2022), true),
    k(pda(['__event_authority'], PUMP)),
    k(PUMP),
  ];
  if (quote) {
    // remaining accounts for a pump-coin quote, in the documented order; extra writability is harmless, missing writability fails
    keys.push(k(quote.mint), k(ata(curve, quote.mint, quote.tokenProgram), true), k(quote.tokenProgram), k(QUOTE_CONTROL, true), k(curveOf(quote.mint), true));
    if (quote.migrated) keys.push(k(quote.pool.pool, true), k(quote.pool.base, true), k(quote.pool.quote, true));
  }
  return { program: PUMP, keys, data: createV2Data({ name, symbol, uri, creator: user, creatorFeeBps }) };
}

export const computeIxs = (units, microLamports) => [
  { program: COMPUTE_BUDGET, keys: [], data: Buffer.concat([Buffer.from([2]), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(units); return b; })()]) },
  ...(microLamports > 0 ? [{ program: COMPUTE_BUDGET, keys: [], data: Buffer.concat([Buffer.from([3]), u64le(microLamports)]) }] : []),
];

// ---- a legacy transaction message ----
const cu16 = (n) => { const out = []; for (;;) { let b = n & 0x7f; n >>= 7; if (n) { out.push(b | 0x80); } else { out.push(b); break; } } return Buffer.from(out); };

/** Compile instructions into a legacy message; payer first. Returns { message, keys, required }. */
export function compile(ixs, payer, blockhash) {
  const meta = new Map();
  const touch = (pubkey, writable, signer) => { const m = meta.get(pubkey) || { writable: false, signer: false }; m.writable ||= writable; m.signer ||= signer; meta.set(pubkey, m); };
  touch(payer, true, true);
  for (const ix of ixs) { for (const a of ix.keys) touch(a.pubkey, a.writable, a.signer); touch(ix.program, false, false); }
  const all = [...meta.entries()];
  const group = (s, w) => all.filter(([p, m]) => m.signer === s && m.writable === w && p !== payer).map(([p]) => p);
  const order = [payer, ...group(true, true), ...group(true, false), ...group(false, true), ...group(false, false)];
  const idx = new Map(order.map((p, i) => [p, i]));
  const signers = order.filter((p) => meta.get(p).signer), roSigned = signers.filter((p) => !meta.get(p).writable).length;
  const roUnsigned = order.filter((p) => !meta.get(p).signer && !meta.get(p).writable).length;
  const parts = [Buffer.from([signers.length, roSigned, roUnsigned]), cu16(order.length), ...order.map(key), key(blockhash), cu16(ixs.length)];
  for (const ix of ixs) parts.push(Buffer.from([idx.get(ix.program)]), cu16(ix.keys.length), Buffer.from(ix.keys.map((a) => idx.get(a.pubkey))), cu16(ix.data.length), ix.data);
  return { message: Buffer.concat(parts), keys: order, required: signers.length };
}

/** A transaction with empty signature slots, and one signer's signature filled in. */
export function withSignature({ message, keys, required }, signer, privateKey) {
  const sigs = Buffer.alloc(64 * required);
  const i = keys.slice(0, required).indexOf(signer);
  if (i < 0) throw new Error('not a signer');
  crypto.sign(null, message, privateKey).copy(sigs, 64 * i);
  return Buffer.concat([cu16(required), sigs, message]);
}
