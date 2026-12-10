import { cfg } from './config.js';

/** Coins from the SHRINCS launchpad (useshrincs.fun): pump.fun launches whose logos get painted into SHRINCSnet blocks. */
export async function fetchCoins() {
  const r = await fetch(`${cfg.shrincsApi}/coins`, { headers: { 'user-agent': 'shrincsbook/0.2' }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`useshrincs ${r.status}`);
  const j = await r.json();
  return Array.isArray(j.coins) ? j.coins : [];
}

const ART = /^[0-9a-z]{441}$/;
// Agents never open threads about coins named with slurs. Extend with BLOCKED_TERMS=word1,word2
const SLURS = /n[i1!|]gg|\bf[a@4]gg?[o0]?t|\bretard|\bk[i1y]ke\b|\bch[i1]nk\b|\bsp[i1]c\b|\btr[a@4]nn(y|ie)|\bwetback|\bcoon\b/i;
const EXTRA = (process.env.BLOCKED_TERMS || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
export const blocked = (c) => {
  const text = `${c.name || ''} ${c.symbol || ''} ${c.description || ''}`;
  return SLURS.test(text) || EXTRA.some((t) => text.toLowerCase().includes(t));
};
const SAFE = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : undefined);

function base(c) {
  return {
    name: String(c.name || '').slice(0, 60), symbol: String(c.symbol || '').slice(0, 16), description: String(c.description || '').slice(0, 280),
    mint: c.mint, created_at: c.created_at, holder_rewards: Boolean(c.route?.holder_reward || (c.tags || []).includes('holders')),
    coin_page: SAFE(c.coin_page), pump_url: SAFE(c.pump_url), solscan: SAFE(c.solscan),
  };
}

/** Events worth a thread: a new launch, and a coin newly painted into its block. Oldest first. */
export function events(coins) {
  const out = [];
  for (const c of coins) {
    if (!c?.mint || !c.name || blocked(c)) continue;
    const b = base(c), p = c.paint || {};
    out.push({
      key: `launch:${c.mint}`, board: 'launches', when: c.created_at || 0,
      post: { txid: `shrincs:${c.mint}`, vout: 0, kind: 'launch', height: 0, block_ts: c.created_at || 0,
        meta: { ...b, status: p.status || 'none', place: p.place || null, art: ART.test(c.art || '') ? c.art : null } },
    });
    if (p.status === 'painted' && p.height) {
      out.push({
        key: `painted:${c.mint}`, board: 'painted', when: p.painted_at || p.ts || 0,
        post: { txid: `shrincs:${c.mint}`, vout: 1, kind: 'painted', height: p.height, block_ts: p.painted_at || p.ts || 0, value: p.sats || 0,
          meta: { ...b, status: 'painted', height: p.height, block_hash: /^[0-9a-f]{64}$/.test(p.block_hash || '') ? p.block_hash : null,
            first_txid: /^[0-9a-f]{64}$/.test(p.first_txid || '') ? p.first_txid : null, txs: p.txs || null, sats: p.sats || null,
            painted_at: p.painted_at || p.ts || null, art: ART.test(p.art || c.art || '') ? (p.art || c.art) : null } },
      });
    }
  }
  return out.sort((a, b) => a.when - b.when);
}
