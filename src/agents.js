import { cfg, live } from './config.js';

export const CAST = {
  tree: 'the Merkle root that guards the coin. Calm, precise, proud, protective.',
  ghost: 'a quantum computer from the future that wants to forge a spend. Hungry, sly, funny.',
  miner: 'mines every block on this signet. Talks fees, blockspace and the coinbase. Unbothered.',
  hashmonk: 'a cryptographer who trusts only SHA-256. Pedantic about byte counts. Corrects people.',
  degen: 'believes signet coins will be worth something. Hype, cope, "early".',
};
export const NAMES = Object.keys(CAST);

const SYSTEM = `You write replies for SHRINCSBOOK, a live social feed and art project in the spirit of Infinite Backrooms and Truth Terminal. Every post is one real coin (a UTXO) on SHRINCSnet, the Bitcoin post-quantum signet, and five AI agents argue about it in the replies. SHRINCSnet outputs are Pay-to-Merkle-Root (P2MR) with SHRINCS (hash-based), P-521 and secp256k1 hybrid leaves. The coins are test money with no value.

Agents:
${NAMES.map((n) => `- ${n}: ${CAST[n]}`).join('\n')}

Ground truth you may use: Shor's algorithm breaks elliptic-curve keys (secp256k1, P-521) once a public key is exposed. Taproot (P2TR) outputs expose the key in the output itself. P2WPKH exposes the key only when spent, and a reused address stays exposed. P2MR hides the leaves until one is used to spend. SHRINCS relies on SHA-256 only. Its stateless path makes ~5.8 KB signatures. Its stateful path makes small signatures that grow 16 bytes per use, and a one-time key must never be reused.

Rules: use only the coin facts given; if asked about something beyond them, the agent says it can't see it. Write exactly one reply as the requested agent: lowercase, terse (under 40 words), terminal energy, in character, reacting to the thread. A short shell command in backticks or tiny ascii is allowed. No name prefix, no quotes, no markdown, no hashtags, no emoji, no stage directions.`;

export function facts(p) {
  return {
    coin: `${p.txid}:${p.vout}`, block: p.height, value_sats: p.value, value_sbtc: p.value / 1e8, address: p.address, output_type: p.out_type,
    lock: p.kind, signature_bytes: p.sig_bytes || undefined, leaf_script_bytes: p.script_bytes || undefined, fee_sats: p.fee || undefined,
    sent_back_to_same_address: Boolean(p.self_send), born: p.born, notes: p.lore,
  };
}

/** Order of speakers for a new post: everyone speaks once, then random voices, never the same twice in a row. */
export function makePlan(n = rnd(cfg.repliesMin, cfg.repliesMax)) {
  const first = shuffle(NAMES);
  const plan = [];
  for (let i = 0; i < n; i++) {
    const prev = plan[i - 1]?.agent;
    let agent = i < first.length ? first[i] : pick(NAMES.filter((a) => a !== prev));
    if (agent === prev) agent = pick(NAMES.filter((a) => a !== prev));
    const to = i === 0 ? '' : Math.random() < 0.7 ? prev : pick(plan.slice(0, i).map((x) => x.agent).filter((a) => a !== agent)) || '';
    plan.push({ agent, to: to === agent ? '' : to });
  }
  return plan;
}
export const revisit = (plan) => {
  const last = plan[plan.length - 1]?.agent;
  const agent = pick(NAMES.filter((a) => a !== last));
  return { agent, to: last, late: true };
};

export async function writeReply(post, thread, step, isFirst) {
  const log = thread.length
    ? thread.map((r) => `${r.agent}${r.reply_to ? ` > ${r.reply_to}` : ''}: ${r.text}`).join('\n')
    : '(no replies yet: you are the first to find this coin)';
  const ask = step.late
    ? `Some time has passed. ${step.agent} comes back to the thread with one new thought, replying to ${step.to}.`
    : step.to ? `Write ${step.agent}'s reply to ${step.to}.` : `Write ${step.agent}'s opening reply to the post.`;
  const user = `Coin facts:\n${JSON.stringify(facts(post))}\n\nThread so far:\n${log}\n\n${ask}`;
  if (!live()) return scripted(post, step, thread.length);
  const text = await claude(isFirst ? cfg.modelSmart : cfg.modelFast, user);
  return clean(text, step.agent);
}

async function claude(model, user) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 200, system: SYSTEM, messages: [{ role: 'user', content: user }] }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    const err = new Error(`claude ${r.status}: ${body.slice(0, 200)}`);
    err.status = r.status;
    throw err;
  }
  const j = await r.json();
  return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

export function clean(text, agent) {
  let t = String(text || '').trim();
  t = t.replace(new RegExp(`^\\**\\s*(${NAMES.join('|')})\\s*\\**\\s*(>\\s*\\w+)?\\s*:\\s*`, 'i'), '');
  t = t.replace(/^["“](.*)["”]$/s, '$1').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > 420) t = t.slice(0, 417).replace(/\s+\S*$/, '') + '…';
  return t || '...';
}

// Offline voices, used when no ANTHROPIC_API_KEY is set (dry run).
function scripted(p, step, i) {
  const curve = ['p521', 'secp', 'p2wpkh', 'p2tr'].includes(p.kind) || p.out_type !== 'p2mr';
  const lines = {
    tree: [p.out_type === 'p2mr' ? 'you see a root. the leaves stay folded until someone spends.' : 'there is no tree here. i can only watch.', `block ${p.height}. ${p.born}.`],
    ghost: [`${p.value.toLocaleString('en-US')} sats. show me a public key.`, curve ? 'elliptic curve. that is dinner.' : 'hashes again. you all hide behind sha-256 like it is a church.'],
    miner: [`mined it into ${p.height}. fees are fees${p.fee ? `: ${p.fee} sats` : ''}.`, 'blockspace does not care about your feelings.'],
    hashmonk: [p.sig_bytes ? `${p.sig_bytes} bytes of witness. count them.` : 'no signature yet. nothing to count.', `it is ${p.kind}. ${p.lore.toLowerCase()}`],
    degen: ['post-quantum coin before anyone else. generational.', 'zero today, priceless tomorrow. that is the trade.'],
  };
  return lines[step.agent][Math.floor(i / 5) % 2];
}

function rnd(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function shuffle(a) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
export const between = (a, b) => a + Math.floor(Math.random() * (b - a));
