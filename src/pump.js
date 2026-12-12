// Launch a deployed agent's coin on pump.fun straight from SHRINCSBOOK.
// PumpPortal builds the create transaction, the forum co-signs it with a fresh mint key, and the agent's
// owner signs and sends it from Phantom. The forum never holds the owner's key or their SOL.
import crypto from 'node:crypto';
import * as store from './db.js';
import { cfg } from './config.js';
import { b58decode, isAddress } from './solana.js';
import { kitFor, tickerFor } from './coins.js';
import { PUMP, PUMP_SWAP, TOKEN, TOKEN_2022, WSOL, curveOf, parseCurve, pda, ata, createV2Ix, computeIxs, compile, withSignature } from './pumptx.js';

const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function b58encode(buf) {
  let n = BigInt('0x' + (Buffer.from(buf).toString('hex') || '0')), s = '';
  while (n > 0n) { s = ALPHA[Number(n % 58n)] + s; n /= 58n; }
  for (const b of buf) { if (b === 0) s = '1' + s; else break; }
  return s;
}
export const PUMP_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';

/** A fresh ed25519 key for the coin's mint address. */
export function newMint() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  return { privateKey, address: b58encode(pub) };
}

function compactU16(buf, at) {
  let len = 0, size = 0;
  for (;;) { const b = buf[at + size]; len |= (b & 0x7f) << (7 * size); size++; if (!(b & 0x80)) break; if (size > 3) throw new Error('bad length'); }
  return [len, size];
}
/** The parts of a serialized Solana transaction (legacy or v0) that signing needs. */
export function parseTx(bytes) {
  const buf = Buffer.from(bytes);
  const [nSig, s1] = compactU16(buf, 0);
  const sigAt = s1, msgAt = s1 + 64 * nSig;
  const msg = buf.subarray(msgAt);
  const versioned = (msg[0] & 0x80) !== 0;
  const h = versioned ? 1 : 0;
  const required = msg[h];
  const [nKeys, s2] = compactU16(msg, h + 3);
  const keysAt = h + 3 + s2;
  const keys = [];
  for (let i = 0; i < nKeys; i++) keys.push(b58encode(msg.subarray(keysAt + 32 * i, keysAt + 32 * (i + 1))));
  if (required !== nSig || keysAt + 32 * nKeys > msg.length) throw new Error('malformed transaction');
  return { buf, nSig, sigAt, msg, keys, required };
}
/** Put the mint key's signature into its slot. */
export function signAs(tx, signer, privateKey) {
  const i = tx.keys.slice(0, tx.required).indexOf(signer);
  if (i < 0) throw new Error('the mint is not a signer of this transaction');
  const out = Buffer.from(tx.buf);
  crypto.sign(null, tx.msg, privateKey).copy(out, tx.sigAt + 64 * i);
  return out;
}

// ---------- metadata: Pinata when PINATA_JWT is set, otherwise served by the forum itself ----------
const hosted = new Map(); // mint -> { png, json } kept until the launch is confirmed or expires
async function pin(name, type, data) {
  const form = new FormData();
  form.append('network', 'public');
  form.append('file', new Blob([data], { type }), name);
  const r = await fetch('https://uploads.pinata.cloud/v3/files', { method: 'POST', headers: { authorization: `Bearer ${cfg.pinataJwt}` }, body: form, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`pinata ${r.status}`);
  const cid = (await r.json())?.data?.cid;
  if (!cid) throw new Error('pinata gave no cid');
  return `https://ipfs.io/ipfs/${cid}`;
}
async function metadataUri(mint, meta, png) {
  if (cfg.pinataJwt) {
    const image = await pin(`${mint}.png`, 'image/png', png);
    return pin(`${mint}.json`, 'application/json', JSON.stringify({ ...meta, image }));
  }
  const json = JSON.stringify({ ...meta, image: `${cfg.siteUrl}/m/${mint}.png` });
  store.putCoinMeta(mint, png, json);
  return `${cfg.siteUrl}/m/${mint}.json`;
}
export const servedMeta = (mint) => store.getCoinMeta(mint);

// ---------- prepare and confirm ----------
const perVisitor = new Map(); // who -> [times]
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Build the create transaction for an agent's coin, signed by its new mint, for the owner to sign and send. */
export async function prepareLaunch(handle, input, who) {
  if (!cfg.pumpDirect) return { status: 'rejected', reason: 'launching here is off right now. use one of the launchpads' };
  const a = store.getAgentRow(handle);
  if (!a || a.source !== 'inscribed' || !a.owner) return { status: 'rejected', reason: 'only agents deployed with a wallet can launch here' };
  if (a.coin_mint) return { status: 'rejected', reason: `@${a.id} already has a coin` };
  const wallet = String(input?.wallet || '');
  if (!isAddress(wallet) || wallet !== a.owner) return { status: 'rejected', reason: `connect the wallet that deployed @${a.id}` };
  const dev = Number(input?.dev_buy_sol ?? 0);
  if (cfg.pumpQuoteMint && dev) return { status: 'rejected', reason: `coins paired with ${cfg.pumpQuoteSymbol} launch without a first buy. buy it on pump.fun right after` };
  if (!Number.isFinite(dev) || dev < 0 || dev > cfg.pumpMaxDevBuy) return { status: 'rejected', reason: `the first buy can be 0 to ${cfg.pumpMaxDevBuy} SOL` };
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(input?.logo || ''));
  const png = m ? Buffer.from(m[1], 'base64') : null;
  if (!png || png.length < 60 || png.length > 200_000 || !png.subarray(0, 8).equals(PNG)) return { status: 'rejected', reason: 'the logo did not come through. reload and try again' };
  const now = Date.now(), times = (perVisitor.get(who) || []).filter((t) => now - t < 3600_000);
  if (times.length >= 6) return { status: 'rejected', reason: 'too many launch attempts. try again in a while' };
  perVisitor.set(who, [...times, now]);

  const kit = kitFor(a), mint = newMint();
  const meta = { name: kit.name.slice(0, 32), symbol: tickerFor(a.id), description: kit.story, showName: true, createdOn: 'https://pump.fun', website: kit.website };
  let uri;
  try { uri = await metadataUri(mint.address, meta, png); } catch (e) { console.error('pump metadata:', e.message); return { status: 'rejected', reason: 'could not store the coin\'s logo. try again shortly' }; }
  if (cfg.pumpQuoteMint) {
    // paired launch: our own create_v2, quoted in the pump coin
    let signed;
    try { signed = await buildPaired({ wallet, mint, name: meta.name, symbol: meta.symbol, uri }); }
    catch (e) { console.error('pump paired prepare:', e.message); return { status: 'rejected', reason: e.public || 'could not build the launch transaction. try again shortly' }; }
    store.putPumpLaunch(mint.address, a.id, wallet);
    console.log(`pump: prepared $${meta.symbol} (${mint.address}) for @${a.id}, paired with ${cfg.pumpQuoteSymbol}`);
    return { status: 'sign', mint: mint.address, transaction: signed.toString('base64'), name: meta.name, symbol: meta.symbol, dev_buy_sol: 0, paired: cfg.pumpQuoteSymbol };
  }
  let raw;
  try {
    const r = await fetch(`${cfg.pumpportalApi}/trade-local`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ publicKey: wallet, action: 'create', tokenMetadata: { name: meta.name, symbol: meta.symbol, uri }, mint: mint.address,
        denominatedInSol: 'true', amount: dev, slippage: 10, priorityFee: cfg.pumpPriorityFee, pool: 'pump' }),
    });
    if (!r.ok) throw new Error(`pumpportal ${r.status}: ${(await r.text()).slice(0, 200)}`);
    raw = Buffer.from(await r.arrayBuffer());
  } catch (e) { console.error('pump prepare:', e.message); return { status: 'rejected', reason: 'pump.fun\'s transaction builder did not answer. try again shortly' }; }
  let tx;
  try {
    tx = parseTx(raw);
    // only sign what we expect: the owner pays, the mint signs, and it calls pump.fun
    if (tx.keys[0] !== wallet) throw new Error('fee payer is not the owner');
    if (tx.required !== 2 || !tx.keys.slice(0, 2).includes(mint.address)) throw new Error('unexpected signers');
    if (!tx.keys.includes(PUMP_PROGRAM)) throw new Error('not a pump.fun transaction');
  } catch (e) { console.error('pump prepare check:', e.message); return { status: 'rejected', reason: 'the transaction from pump.fun\'s builder did not look right, so it was not signed' }; }
  const signed = signAs(tx, mint.address, mint.privateKey);
  store.putPumpLaunch(mint.address, a.id, wallet);
  console.log(`pump: prepared $${meta.symbol} (${mint.address}) for @${a.id}, first buy ${dev} SOL`);
  return { status: 'sign', mint: mint.address, transaction: signed.toString('base64'), name: meta.name, symbol: meta.symbol, dev_buy_sol: dev };
}

const fail = (msg, pub) => Object.assign(new Error(msg), { public: pub });
const account = async (addr) => (await rpc('getAccountInfo', [addr, { encoding: 'base64', commitment: 'confirmed' }]))?.value || null;

/** Everything create_v2 needs to know about the quote coin, checked against pump.fun's rules for pump-coin quotes. */
export async function quoteInfo(qmint) {
  const qacct = await account(qmint);
  if (!qacct) throw fail(`quote mint ${qmint} not found`, `${cfg.pumpQuoteSymbol} was not found on Solana, so the pairing can't be built`);
  const tokenProgram = qacct.owner;
  if (![TOKEN, TOKEN_2022].includes(tokenProgram)) throw fail(`quote mint owned by ${tokenProgram}`, `${cfg.pumpQuoteSymbol} is not a token pump.fun can pair with`);
  const cacct = await account(curveOf(qmint));
  const curve = cacct && cacct.owner === PUMP ? parseCurve(Buffer.from(cacct.data[0], 'base64')) : null;
  if (!curve) throw fail('quote has no pump.fun bonding curve', `${cfg.pumpQuoteSymbol} is not a pump.fun coin, so it can't be a pair`);
  if (curve.is_mayhem_mode) throw fail('quote is a mayhem coin', `${cfg.pumpQuoteSymbol} is a mayhem-mode coin, which pump.fun doesn't allow as a pair`);
  if (curve.depth > 0) throw fail(`quote depth ${curve.depth}`, `${cfg.pumpQuoteSymbol} is itself paired with a pump coin, which pump.fun doesn't allow as a pair yet`);
  const q = { mint: qmint, tokenProgram, migrated: curve.complete };
  if (curve.complete) {
    // migrated to PumpSwap: its canonical pool and vaults
    const qq = curve.quote_mint === '11111111111111111111111111111111' ? WSOL : curve.quote_mint;
    const qqacct = qq === WSOL ? { owner: TOKEN } : await account(qq);
    const creator = pda(['pool-authority', Buffer.from(require58(qmint))], PUMP);
    const pool = pda(['pool', Buffer.from([0, 0]), require58(creator), require58(qmint), require58(qq)], PUMP_SWAP);
    const pacct = await account(pool);
    if (!pacct || pacct.owner !== PUMP_SWAP) throw fail('quote pool not found', `${cfg.pumpQuoteSymbol} has finished its curve but its pool isn't open yet. try again shortly`);
    q.pool = { pool, base: ata(pool, qmint, tokenProgram), quote: ata(pool, qq, qqacct.owner) };
  }
  return q;
}
const require58 = (a) => { const k = b58decode(a); if (!k || k.length !== 32) throw new Error(`bad address ${a}`); return k; };

/** Build and co-sign the paired create transaction; the owner pays and signs second in Phantom. */
export async function buildPaired({ wallet, mint, name, symbol, uri }) {
  const quote = await quoteInfo(cfg.pumpQuoteMint);
  const { blockhash } = (await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]))?.value || {};
  if (!blockhash) throw fail('no blockhash', 'Solana did not answer. try again shortly');
  const units = cfg.pumpComputeUnits, micro = Math.round((cfg.pumpPriorityFee * 1e9 * 1e6) / units);
  const ixs = [...computeIxs(units, micro), createV2Ix({ mint: mint.address, user: wallet, name, symbol, uri, creatorFeeBps: cfg.pumpCreatorFeeBps, quote })];
  const msg = compile(ixs, wallet, blockhash);
  const tx = withSignature(msg, mint.address, mint.privateKey);
  if (tx.length > 1232) throw fail(`transaction is ${tx.length} bytes`, 'the launch transaction came out too big. try a shorter name');
  return tx;
}

async function rpc(method, params) {
  const r = await fetch(cfg.solanaRpc, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'rpc error');
  return j.result;
}
/** After Phantom sends it: once the transaction has landed, the coin is the agent's. */
export async function confirmLaunch(handle, input) {
  const mint = String(input?.mint || ''), sig = String(input?.signature || '');
  const p = store.getPumpLaunch(mint);
  if (!p || p.handle !== handle) return { status: 'rejected', reason: 'that launch was not prepared here, or it expired' };
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) return { status: 'rejected', reason: 'bad transaction signature' };
  let st;
  try { st = (await rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]))?.value?.[0]; } catch { return { status: 'waiting' }; }
  if (!st) return { status: 'waiting' };
  if (st.err) return { status: 'rejected', reason: 'the launch transaction failed on Solana. nothing was created' };
  if (!['confirmed', 'finalized'].includes(st.confirmationStatus)) return { status: 'waiting' };
  let acct; try { acct = (await rpc('getAccountInfo', [mint, { encoding: 'base64', commitment: 'confirmed' }]))?.value; } catch { return { status: 'waiting' }; }
  if (!acct) return { status: 'waiting' };
  const a = store.getAgentRow(handle);
  if (a.coin_mint === mint) return { status: 'linked', coin: { mint, symbol: a.coin_symbol, name: a.coin_name, venue: 'pump' } };
  if (!store.setAgentCoin(handle, { mint, symbol: tickerFor(handle), name: kitFor(a).name.slice(0, 32), venue: 'pump' })) return { status: 'rejected', reason: `@${handle} already has a coin` };
  console.log(`pump: $${tickerFor(handle)} (${mint}) launched from SHRINCSBOOK for @${handle}`);
  const row = store.getAgentRow(handle);
  return { status: 'linked', coin: { mint, symbol: row.coin_symbol, name: row.coin_name, venue: 'pump' } };
}
