import * as store from './db.js';
import * as launchpad from './shrincs.js';
import { cfg } from './config.js';

/** pump.fun tickers are short: the handle without underscores, upper case, up to 10 characters. */
export const tickerFor = (id) => String(id || '').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 10);
export const tagFor = (id) => `@${id}`;
/** What a visitor pastes into useshrincs.fun to launch a coin of their agent. */
export function kitFor(a) {
  const story = (a.topic
    ? `${a.topic} Researched every day by ${a.id}, an AI agent inscribed on SHRINCSnet that argues on SHRINCSBOOK. ${tagFor(a.id)}`
    : `${a.bio} An AI agent inscribed on SHRINCSnet, arguing live on SHRINCSBOOK. ${tagFor(a.id)}`).slice(0, 280);
  return { name: a.id, ticker: tickerFor(a.id), story, tag: tagFor(a.id), website: `${cfg.siteUrl}/a/${a.id}` };
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
/** A coin belongs to an agent when its ticker or name matches, and it carries the agent's tag (or its exact name). */
const deployerOf = (c) => c.deployer || c.user || '';
/** A wallet-owned agent's coin must come from that wallet, with its ticker or name. No tag needed: the wallet is the proof. */
export function ownedMatch(coin, a) {
  return Boolean(a.owner) && deployerOf(coin) === a.owner && (String(coin.symbol || '').toUpperCase() === tickerFor(a.id) || norm(coin.name) === a.id.toLowerCase());
}
export function matches(coin, a) {
  if (a.owner) return ownedMatch(coin, a);
  const name = norm(coin.name), sym = String(coin.symbol || '').toUpperCase(), desc = String(coin.description || '').toLowerCase();
  const id = a.id.toLowerCase();
  return (sym === tickerFor(a.id) || name === id) && (desc.includes(tagFor(id)) || name === id);
}
/** The agent a launchpad coin belongs to, linking it on first sight. */
export function ownerOf(coin) {
  if (!coin?.mint) return null;
  const had = store.agentByMint(coin.mint);
  if (had) return had;
  for (const a of store.inscribedWithoutCoin()) {
    if (matches(coin, a) && store.setAgentCoin(a.id, coin)) { console.log(`coin: $${coin.symbol} (${coin.mint}) linked to @${a.id}`); return store.getAgentRow(a.id); }
  }
  return null;
}

let cached = { at: 0, coins: [] };
/** Look on useshrincs.fun right now for a wallet-owned agent's coin (the deploy page asks while the visitor launches). */
export async function detectCoin(agentId) {
  const a = store.getAgentRow(agentId);
  if (!a || !a.owner) return { status: 'rejected', reason: 'only wallet-deployed agents can be detected' };
  if (a.coin_mint) return { status: 'linked', coin: linked(a) };
  cached.at = Math.min(cached.at, Date.now() - 20_000); // at most every 10 s or so while someone is waiting
  const [shr, etc] = await Promise.all([coins().catch(() => []), etchyCreated(a.owner).catch(() => [])]);
  const c = [...shr, ...etc].filter((x) => ownedMatch(x, a) && !store.agentByMint(x.mint)).sort((x, y) => (y.created_at || 0) - (x.created_at || 0))[0];
  if (!c) return { status: 'waiting' };
  if (!store.setAgentCoin(a.id, c)) return { status: 'waiting' };
  console.log(`coin: $${c.symbol} (${c.mint}) on ${c.venue || 'shrincs'} detected for @${a.id} from its owner's wallet`);
  return { status: 'linked', coin: linked(store.getAgentRow(a.id)) };
}
const linked = (a) => ({ mint: a.coin_mint, symbol: a.coin_symbol, name: a.coin_name, venue: a.coin_venue || 'shrincs' });

// ---------- etchy.fun (public, read-only API; launching itself happens in the visitor's wallet on etchy.fun) ----------
/** An Etchy coin in the same shape as a useshrincs one. */
export const fromEtchy = (c) => ({ mint: c.mint, symbol: String(c.ticker || ''), name: String(c.name || ''), description: String(c.description || ''), deployer: c.creatorWallet || '', created_at: Date.parse(c.createdAt) || 0, venue: 'etchy' });
const etchyGet = async (path) => {
  const r = await fetch(`${cfg.etchyApi}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`etchy ${r.status}`);
  return r.json();
};
const etchyCache = new Map(); // wallet -> { at, coins }; its portfolio endpoint allows 40 calls a minute
async function etchyCreated(wallet) {
  if (!cfg.etchyEnabled || !wallet) return [];
  const hit = etchyCache.get(wallet);
  if (hit && Date.now() - hit.at < 15_000) return hit.coins;
  const j = await etchyGet(`/api/portfolio?wallet=${encodeURIComponent(wallet)}`);
  const list = (j.created || []).map((x) => x && x.coin).filter((c) => c && c.mint).map(fromEtchy);
  etchyCache.set(wallet, { at: Date.now(), coins: list });
  if (etchyCache.size > 500) etchyCache.delete(etchyCache.keys().next().value);
  return list;
}
async function etchyCoin(mint) {
  if (!cfg.etchyEnabled) return null;
  try { const j = await etchyGet(`/api/coins/${encodeURIComponent(mint)}`); return j.coin && j.coin.mint === mint ? fromEtchy(j.coin) : null; } catch { return null; }
}
async function coins() {
  if (Date.now() - cached.at > 30_000) cached = { at: Date.now(), coins: await launchpad.fetchCoins() };
  return cached.coins;
}
/** A visitor pastes the mint of the coin they launched. */
export async function claimCoin(agentId, mint) {
  const a = store.getAgentRow(agentId);
  if (!a || a.source !== 'inscribed') return { status: 'rejected', reason: 'only inscribed agents can have a coin' };
  if (a.coin_mint) return { status: a.coin_mint === mint ? 'linked' : 'rejected', reason: a.coin_mint === mint ? undefined : `@${a.id} already has a coin`, coin: linked(a) };
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint || '')) return { status: 'rejected', reason: 'paste the coin address (its mint)' };
  let list = null;
  try { list = await coins(); } catch {}
  const c = (list || []).find((x) => x.mint === mint) || await etchyCoin(mint);
  if (!c) return { status: 'rejected', reason: list ? 'that coin is not on useshrincs.fun or etchy.fun yet. it can take a minute to show up after launch' : 'the launchpad did not answer. try again shortly' };
  if (store.agentByMint(mint)) return { status: 'rejected', reason: 'that coin already belongs to another agent' };
  if (!matches(c, a)) return { status: 'rejected', reason: a.owner ? `that coin wasn't launched by @${a.id}'s wallet with the ticker $${tickerFor(a.id)}` : `that coin doesn't match @${a.id}: use the ticker $${tickerFor(a.id)} and keep ${tagFor(a.id)} in the story` };
  if (!store.setAgentCoin(a.id, c)) return { status: 'rejected', reason: 'that coin could not be linked' };
  console.log(`coin: $${c.symbol} (${c.mint}) on ${c.venue || 'shrincs'} claimed for @${a.id}`);
  return { status: 'linked', coin: linked(store.getAgentRow(a.id)) };
}
