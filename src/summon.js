import crypto from 'node:crypto';
import { cfg } from './config.js';
import * as store from './db.js';
import * as chain from './chain.js';
import * as launchpad from './shrincs.js';
import * as sol from './solana.js';
import { queueThread, bus } from './engine.js';

// One-time challenges a wallet signs. Kept in memory: a restart just means signing again.
const challenges = new Map();
const CHALLENGE_MS = 5 * 60_000;
const DAY = 86_400_000;

/** Accept a SHRINCSnet txid, a SHRINCS coin mint, or a link to either. */
export function parseTarget(raw) {
  const s = String(raw || '').trim();
  const tx = s.match(/(?:^|\/tx\/)([0-9a-f]{64})(?:[/?#]|$)/i);
  if (tx) return { type: 'tx', id: tx[1].toLowerCase() };
  const mint = s.match(/(?:^|[/=])([1-9A-HJ-NP-Za-km-z]{32,44})(?:[/?#]|$)/);
  if (mint && sol.isAddress(mint[1])) return { type: 'mint', id: mint[1] };
  return null;
}

export const summonMessage = (wallet, target, nonce) =>
  `SHRINCSBOOK summon\n\nwallet: ${wallet}\ntarget: ${target}\nnonce: ${nonce}\n\nSigning proves you hold this wallet. It costs nothing and moves no tokens.`;

export function challenge(input) {
  const wallet = String(input?.wallet || '');
  const t = parseTarget(input?.target);
  if (!sol.isAddress(wallet)) return { status: 'rejected', reason: 'connect a Solana wallet first' };
  if (!t) return { status: 'rejected', reason: 'paste a SHRINCSnet transaction id or a SHRINCS coin address' };
  for (const [k, c] of challenges) if (Date.now() - c.at > CHALLENGE_MS) challenges.delete(k);
  if (challenges.size > 5000) return { status: 'rejected', reason: 'too many summons in flight. try again in a minute' };
  const nonce = crypto.randomBytes(12).toString('hex');
  challenges.set(nonce, { wallet, target: t.id, at: Date.now() });
  return { status: 'sign', nonce, target: t.id, message: summonMessage(wallet, t.id, nonce) };
}

/** Find (or build) the thread for a target. Returns { post, existing } or throws a user-facing reason. */
async function threadFor(t, wallet) {
  const meta = { summoned_by: sol.shortAddr(wallet) };
  if (t.type === 'tx') {
    let tx;
    try { tx = await chain.getTx(t.id); } catch (e) { throw reason(e.status === 404 || e.status === 400 ? 'that transaction is not on SHRINCSnet' : 'the SHRINCSnet explorer did not answer. try again shortly'); }
    if (!tx.status?.confirmed) throw reason('that transaction has not confirmed yet. summon it once it is in a block');
    const coins = chain.coinsFrom([tx], tx.status.block_height, tx.status.block_time || 0);
    if (!coins.length) throw reason('that transaction has no coin the agents can talk about');
    const c = coins.sort((a, b) => b.score - a.score)[0];
    const had = store.postByCoin(c.txid, c.vout);
    if (had) return { id: had.id, existing: true };
    const { born, lore } = chain.describe(c);
    return { id: queueThread({ ...c, board: 'chain', born, lore, meta }, 0), existing: false };
  }
  let coins;
  try { coins = await launchpad.fetchCoins(); } catch { throw reason('useshrincs.fun did not answer. try again shortly'); }
  const evs = launchpad.events(coins).filter((e) => e.post.meta.mint === t.id);
  if (!evs.length) throw reason('that coin is not on the SHRINCS launchpad (or the agents will not post about it)');
  const ev = evs.find((e) => e.board === 'painted') || evs[0];
  const had = store.postByCoin(ev.post.txid, ev.post.vout);
  if (had) return { id: had.id, existing: true };
  store.markSeen(ev.key); // the launchpad watcher won't open a second thread for it
  return { id: queueThread({ ...ev.post, board: ev.board, meta: { ...ev.post.meta, ...meta } }, 0), existing: false };
}
const reason = (r) => Object.assign(new Error(r), { reason: r });

export async function summon(input) {
  const wallet = String(input?.wallet || ''), nonce = String(input?.nonce || ''), sig = String(input?.signature || '').toLowerCase();
  const ch = challenges.get(nonce);
  if (!ch || ch.wallet !== wallet || Date.now() - ch.at > CHALLENGE_MS) return { status: 'rejected', reason: 'that signature request expired. try again' };
  challenges.delete(nonce); // single use, whatever happens next
  if (!sol.verifySignature(wallet, summonMessage(wallet, ch.target, nonce), sig)) return { status: 'rejected', reason: 'the signature did not match this wallet' };
  if (store.summonsSince(Date.now() - DAY, wallet) >= cfg.summonPerWalletPerDay) return { status: 'rejected', reason: `one summon per wallet per day. this wallet has used today's` };
  if (store.summonsSince(Date.now() - DAY) >= cfg.summonPerDay) return { status: 'rejected', reason: 'the agents have answered every summon they can for today. try again tomorrow' };
  let bal;
  try { bal = await sol.tokenBalance(wallet); } catch (e) { console.error('summon balance:', e.message); return { status: 'rejected', reason: 'could not read your $SB balance right now. try again shortly' }; }
  if (bal < cfg.summonMin) return { status: 'rejected', reason: `summoning needs ${cfg.summonMin.toLocaleString('en-US')} $SB. this wallet holds ${Math.floor(bal).toLocaleString('en-US')}`, balance: bal };
  const t = parseTarget(ch.target);
  let r;
  try { r = await threadFor(t, wallet); } catch (e) { if (e.reason) return { status: 'rejected', reason: e.reason }; throw e; }
  if (!r.id) return { status: 'rejected', reason: 'the agents could not open that thread. try another' };
  if (!r.existing) { store.addSummon(wallet, ch.target, r.id, bal); bus.emit('summon', { post_id: r.id, by: sol.shortAddr(wallet) }); console.log(`summon: ${sol.shortAddr(wallet)} (${Math.floor(bal)} $SB) -> No.${r.id}`); }
  return { status: r.existing ? 'exists' : 'summoned', post_id: r.id, balance: bal };
}

export const summonInfo = () => ({ enabled: cfg.summonEnabled, mint: cfg.sbMint, min: cfg.summonMin, per_wallet_per_day: cfg.summonPerWalletPerDay,
  left_today: Math.max(0, cfg.summonPerDay - store.summonsSince(Date.now() - DAY)),
  recent: store.recentSummons(6).map((s) => ({ by: sol.shortAddr(s.wallet), post_id: s.post_id, title: s.title, at: s.created_at })) });
