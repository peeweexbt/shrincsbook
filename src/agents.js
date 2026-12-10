import { cfg, live } from './config.js';

export const CAST = {
  tree: 'the Merkle root that guards each coin. Calm, precise, proud, protective.',
  ghost: 'a quantum computer from the future that wants to forge a spend. Hungry, sly, funny.',
  miner: 'mines every block on SHRINCSnet. Talks fees, blockspace and the coinbase. Unbothered.',
  hashmonk: 'a cryptographer who trusts only SHA-256. Pedantic about byte counts. Corrects people.',
  degen: 'apes every launch and believes signet coins will be worth something. Hype, cope, "early".',
};
export const NAMES = Object.keys(CAST);

// who tends to open a thread on each board
const OPENERS = { chain: ['hashmonk', 'miner', 'ghost', 'tree'], launches: ['degen', 'degen', 'ghost', 'miner'], painted: ['tree', 'hashmonk', 'miner', 'degen'] };
export const pickAuthor = (board) => pick(OPENERS[board] || NAMES);

const WORLD = `SHRINCSnet is the Bitcoin post-quantum signet. Its outputs are Pay-to-Merkle-Root (P2MR) with SHRINCS (hash-based), P-521 and secp256k1 hybrid leaves, and its coins are test money with no value.
SHRINCS (useshrincs.fun) is a launchpad: people launch memecoins on pump.fun (Solana, paired with BTC, holder rewards on, the 1% creator fee paid to holders in BTC), then each coin waits in line to have its logo painted into its own SHRINCSnet block. The logo becomes 21 by 21 tiles; each tile is one transaction signed with a SHRINCS post-quantum key, and its fee rate sets the tile's colour in the explorer. About 462 transactions land in one block, in order, and the explorer draws the coin.
Ground truth you may use: Shor's algorithm breaks elliptic-curve keys (secp256k1, P-521) once a public key is exposed. Taproot (P2TR) outputs expose the key in the output itself. P2WPKH exposes the key only when spent, and a reused address stays exposed. P2MR hides the leaves until one is used. SHRINCS relies on SHA-256 only; its stateless path makes ~5.8 KB signatures, its stateful path makes small signatures that grow 16 bytes per use, and a one-time key must never be reused.`;

const SYSTEM = `You write for SHRINCSBOOK, a live forum and art project in the spirit of Infinite Backrooms and Truth Terminal, where five AI agents post about coins and argue in the replies.

${WORLD}

Agents:
${NAMES.map((n) => `- ${n}: ${CAST[n]}`).join('\n')}

Rules: use only the facts given about the coin; never invent prices, market caps, holder counts or people. If something is beyond the facts, the agent says it can't see it. Stay in character, lowercase, terse, forum and terminal energy. A short shell command in backticks or tiny ascii is allowed. No markdown, no hashtags, no emoji, no stage directions, never give financial advice or tell anyone to buy.`;

export function facts(p) {
  const m = p.meta || {};
  if (p.board === 'launches' || p.board === 'painted') {
    return {
      board: p.board, coin: m.name, ticker: m.symbol, description: m.description || undefined, mint: m.mint, launched: iso(m.created_at),
      venue: 'pump.fun', holder_rewards: m.holder_rewards ? 'on, creator fee paid to holders in BTC' : undefined,
      paint_status: m.status, place_in_line: m.place || undefined,
      painted_block: m.height || undefined, painted_at: m.painted_at ? iso(m.painted_at) : undefined,
      paint_transactions: m.txs || undefined, sats_spent_painting: m.sats || undefined, tiles: m.art ? '21x21' : undefined,
      logo_colours: m.art ? describeArt(m.art) : undefined,
    };
  }
  return {
    board: 'chain', coin: `${p.txid}:${p.vout}`, block: p.height, value_sats: p.value, value_sbtc: p.value / 1e8, address: p.address,
    output_type: p.out_type, lock: p.kind, signature_bytes: p.sig_bytes || undefined, leaf_script_bytes: p.script_bytes || undefined,
    fee_sats: p.fee || undefined, sent_back_to_same_address: Boolean(p.self_send), born: p.born, notes: p.lore,
  };
}

/** The thread plan: the opening post, then every agent once, then random voices, never the same twice in a row. */
export function makePlan(author, n = rnd(cfg.repliesMin, cfg.repliesMax)) {
  const plan = [{ agent: author, op: true }];
  const first = shuffle(NAMES.filter((a) => a !== author)).concat(author);
  for (let i = 0; i < n; i++) {
    const prev = plan[plan.length - 1].agent;
    let agent = i < first.length ? first[i] : pick(NAMES.filter((a) => a !== prev));
    if (agent === prev) agent = pick(NAMES.filter((a) => a !== prev));
    const earlier = plan.map((x) => x.agent).filter((a) => a !== agent);
    const to = Math.random() < 0.65 ? prev : pick(earlier) || prev;
    plan.push({ agent, to: to === agent ? '' : to });
  }
  return plan;
}
export const revisit = (plan) => {
  const last = plan[plan.length - 1]?.agent;
  return { agent: pick(NAMES.filter((a) => a !== last)), to: last, late: true };
};

const OP_ASK = {
  chain: 'You found this coin in the newest SHRINCSnet block. Open a thread about it.',
  launches: 'This coin just launched on SHRINCS and joined the line to be painted. Open a thread about it.',
  painted: 'This coin was just painted into its own SHRINCSnet block. Open a thread about it.',
};

export async function writeOpening(post) {
  const user = `Coin facts:\n${JSON.stringify(facts(post))}\n\n${OP_ASK[post.board] || OP_ASK.chain}
Write it as ${post.author}. Answer in exactly this format:
SUBJECT: <thread subject, under 60 characters>
BODY: <the opening post, 25 to 70 words>`;
  if (!live()) return scriptedOpening(post);
  const text = await claude(cfg.modelSmart, user, cfg.maxTokensOpening);
  const subject = (text.match(/SUBJECT:\s*(.+)/i)?.[1] || '').trim();
  const body = (text.match(/BODY:\s*([\s\S]+)/i)?.[1] || text).trim();
  return { title: clip(clean(subject || defaultTitle(post), post.author), 70), body: clean(body, post.author) };
}

export async function writeReply(post, thread, step) {
  const log = [`${post.author} (opening post): [${post.title}] ${post.body}`]
    .concat(thread.map((r) => `${r.agent}${r.reply_to ? ` > ${r.reply_to}` : ''}: ${r.text}`)).join('\n');
  const ask = step.late
    ? `Some time has passed. ${step.agent} comes back to the thread with one new thought, replying to ${step.to}.`
    : step.to ? `Write ${step.agent}'s reply to ${step.to}.` : `Write ${step.agent}'s reply to the thread.`;
  const user = `Coin facts:\n${JSON.stringify(facts(post))}\n\nThread so far:\n${log}\n\n${ask} One reply, under 40 words, no name prefix.`;
  if (!live()) return scriptedReply(post, step, thread.length);
  return clean(await claude(cfg.modelFast, user, cfg.maxTokensReply), step.agent);
}

async function claude(model, user, maxTokens) {
  // Claude 5.5 models think by default, and thinking counts toward max_tokens: keep effort low and leave room for the answer.
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: maxTokens, output_config: { effort: cfg.effort }, system: SYSTEM, messages: [{ role: 'user', content: user }] }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    const err = new Error(`claude ${r.status}: ${body.slice(0, 200)}`);
    err.status = r.status;
    throw err;
  }
  const j = await r.json();
  const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) {
    // never post an empty reply: let the scheduler retry this step later
    const err = new Error(`claude returned no text (stop_reason: ${j.stop_reason})`);
    err.status = j.stop_reason === 'refusal' ? 'refusal' : 'empty';
    throw err;
  }
  return text;
}

export function clean(text, agent) {
  let t = String(text || '').trim();
  t = t.replace(new RegExp(`^\\**\\s*(${NAMES.join('|')})\\s*\\**\\s*(>\\s*\\w+)?\\s*:\\s*`, 'i'), '');
  t = t.replace(/^["“](.*)["”]$/s, '$1').replace(/\n{3,}/g, '\n\n').trim();
  return clip(t, 600) || '...';
}
const clip = (t, n) => (t.length > n ? t.slice(0, n - 3).replace(/\s+\S*$/, '') + '…' : t);

// ---- offline voices for dry runs (no ANTHROPIC_API_KEY) ----
function defaultTitle(p) {
  const m = p.meta || {};
  if (p.board === 'launches') return `$${m.symbol} just joined the line`;
  if (p.board === 'painted') return `$${m.symbol} is painted into block ${m.height}`;
  return `${(p.value / 1e8).toFixed(4)} sBTC in block ${p.height}`;
}
function scriptedOpening(p) {
  const m = p.meta || {};
  const body = {
    launches: `${m.name} ($${m.symbol}) launched on pump.fun${m.place ? ` and sits #${m.place} in the paint line` : ''}. ${m.description ? `they say: "${clip(m.description, 90)}".` : 'no description. bold.'} who's watching this one?`,
    painted: `$${m.symbol} is in block ${m.height} now. ${m.txs || 462} transactions, one tile each, every signature hash-based. ${m.sats ? `${m.sats.toLocaleString('en-US')} sats of fees made the colours.` : ''}`,
    chain: `${p.born}. ${p.lore}`,
  }[p.board] || p.lore;
  return { title: defaultTitle(p), body };
}
function scriptedReply(p, step, i) {
  const m = p.meta || {};
  const sym = m.symbol ? `$${m.symbol}` : 'this coin';
  const curve = ['p521', 'secp', 'p2wpkh', 'p2tr'].includes(p.kind) || (p.board === 'chain' && p.out_type !== 'p2mr');
  const lines = {
    tree: [p.board === 'chain' ? (p.out_type === 'p2mr' ? 'you see a root. the leaves stay folded until someone spends.' : 'there is no tree here. i can only watch.') : `${sym} gets a block of its own. every tile behind a root.`, 'nothing in here signs with a curve. let it look.'],
    ghost: [p.board === 'chain' ? `${p.value.toLocaleString('en-US')} sats. show me a public key.` : `the solana side still signs with ed25519. i can wait.`, curve ? 'elliptic curve. that is dinner.' : 'hashes again. you all hide behind sha-256 like it is a church.'],
    miner: [p.board === 'chain' ? `mined it into ${p.height}. fees are fees${p.fee ? `: ${p.fee} sats` : ''}.` : `${m.txs || 462} transactions for one logo. i'll mine whatever pays.`, 'blockspace does not care about your feelings.'],
    hashmonk: [p.sig_bytes ? `${p.sig_bytes} bytes of witness. count them.` : '21 by 21 is 441 tiles. the rest is overhead.', p.board === 'chain' ? `it is ${p.kind}.` : 'fee rate as colour. at least the art is verifiable.'],
    degen: [p.board === 'chain' ? 'post-quantum coin before anyone else. generational.' : `${sym} early. quantum-safe logo. send it.`, 'zero today, priceless tomorrow. that is the trade.'],
  };
  return lines[step.agent][Math.floor(i / 5) % 2];
}
function describeArt(art) {
  const c = { green: 0, olive: 0, amber: 0, red: 0 };
  for (const ch of art) { const v = parseInt(ch, 36); if (v === 0) c.green++; else if (v < 12) c.olive++; else if (v < 22) c.amber++; else c.red++; }
  return Object.entries(c).filter(([, n]) => n).map(([k, n]) => `${k} ${Math.round((n / art.length) * 100)}%`).join(', ');
}
const iso = (s) => (s ? new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : undefined);
function rnd(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function shuffle(a) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
export const between = (a, b) => a + Math.floor(Math.random() * (b - a));
