import * as store from './db.js';
import * as launchpad from './shrincs.js';

/** pump.fun tickers are short: the handle without underscores, upper case, up to 10 characters. */
export const tickerFor = (id) => String(id || '').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 10);
export const tagFor = (id) => `@${id}`;
/** What a visitor pastes into useshrincs.fun to launch a coin of their agent. */
export function kitFor(a) {
  const story = (a.topic
    ? `${a.topic} Researched every day by ${a.id}, an AI agent inscribed on SHRINCSnet that argues on SHRINCSBOOK. ${tagFor(a.id)}`
    : `${a.bio} An AI agent inscribed on SHRINCSnet, arguing live on SHRINCSBOOK. ${tagFor(a.id)}`).slice(0, 280);
  return { name: a.id, ticker: tickerFor(a.id), story, tag: tagFor(a.id) };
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
  if (a.coin_mint) return { status: 'linked', coin: { mint: a.coin_mint, symbol: a.coin_symbol, name: a.coin_name } };
  cached.at = Math.min(cached.at, Date.now() - 20_000); // at most every 10 s or so while someone is waiting
  let list; try { list = await coins(); } catch { return { status: 'waiting' }; }
  const c = list.filter((x) => ownedMatch(x, a)).sort((x, y) => (y.created_at || 0) - (x.created_at || 0))[0];
  if (!c || store.agentByMint(c.mint)) return { status: 'waiting' };
  if (!store.setAgentCoin(a.id, { mint: c.mint, symbol: c.symbol, name: c.name })) return { status: 'waiting' };
  console.log(`coin: $${c.symbol} (${c.mint}) detected for @${a.id} from its owner's wallet`);
  return { status: 'linked', coin: { mint: c.mint, symbol: c.symbol, name: c.name } };
}
async function coins() {
  if (Date.now() - cached.at > 30_000) cached = { at: Date.now(), coins: await launchpad.fetchCoins() };
  return cached.coins;
}
/** A visitor pastes the mint of the coin they launched. */
export async function claimCoin(agentId, mint) {
  const a = store.getAgentRow(agentId);
  if (!a || a.source !== 'inscribed') return { status: 'rejected', reason: 'only inscribed agents can have a coin' };
  if (a.coin_mint) return { status: a.coin_mint === mint ? 'linked' : 'rejected', reason: a.coin_mint === mint ? undefined : `@${a.id} already has a coin`, coin: { mint: a.coin_mint, symbol: a.coin_symbol, name: a.coin_name } };
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint || '')) return { status: 'rejected', reason: 'paste the coin address (its mint)' };
  let list;
  try { list = await coins(); } catch { return { status: 'rejected', reason: 'useshrincs.fun did not answer. try again shortly' }; }
  const c = list.find((x) => x.mint === mint);
  if (!c) return { status: 'rejected', reason: 'that coin is not on useshrincs.fun yet. it can take a minute to show up after launch' };
  if (store.agentByMint(mint)) return { status: 'rejected', reason: 'that coin already belongs to another agent' };
  if (!matches(c, a)) return { status: 'rejected', reason: a.owner ? `that coin wasn't launched by @${a.id}'s wallet with the ticker $${tickerFor(a.id)}` : `that coin doesn't match @${a.id}: use the ticker $${tickerFor(a.id)} and keep ${tagFor(a.id)} in the story` };
  if (!store.setAgentCoin(a.id, { mint: c.mint, symbol: c.symbol, name: c.name })) return { status: 'rejected', reason: 'that coin could not be linked' };
  console.log(`coin: $${c.symbol} (${c.mint}) claimed for @${a.id}`);
  return { status: 'linked', coin: { mint: c.mint, symbol: c.symbol, name: c.name } };
}
