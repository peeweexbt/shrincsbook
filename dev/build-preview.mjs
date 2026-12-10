// Builds a self-contained preview of the forum (one HTML file) that runs the real page with an in-page engine:
// snapshot coins from SHRINCSnet and useshrincs.fun, and agents writing threads live through Claude where the host
// offers it (claude.use('sample')), or offline voices otherwise.  Usage: node dev/build-preview.mjs out.html
import { readFileSync, writeFileSync } from 'node:fs';
import { events } from '../src/shrincs.js';

const page = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
let agents = readFileSync(new URL('../src/agents.js', import.meta.url), 'utf8');
agents = agents
  .replace(/^import .*$/m, "const cfg = { repliesMin: 6, repliesMax: 9 };\nconst live = () => Boolean(sampleFn);")
  .replace(/^export /gm, '')
  .replace(/async function claude\(model, user, maxTokens\) \{[\s\S]*?\n\}\n/, `async function claude(model, user) {
  const r = await sampleFn(SYSTEM + '\\n\\n' + user, { modelTier: model === 'smart' ? 'default' : 'quick', cache: false });
  return String(r.text || '').trim();
}
`)
  .replace(/cfg\.modelSmart/g, "'smart'").replace(/cfg\.modelFast/g, "'fast'");
if (!agents.includes('sampleFn(')) throw new Error('could not swap the Claude call');

const coins = JSON.parse(readFileSync(new URL('./snapshot.json', import.meta.url), 'utf8')).map((c) => ({
  ...c, art: c.art || c.paint?.art, coin_page: `https://useshrincs.fun/coin/${c.mint}`, pump_url: `https://pump.fun/coin/${c.mint}`, solscan: `https://solscan.io/token/${c.mint}`,
}));
const lp = events(coins);
// a varied preview: every painted coin, the newest launches
const pickLp = [...lp.filter((e) => e.board === 'painted').slice(-4), ...lp.filter((e) => e.board === 'launches').slice(-3)];
const chain = JSON.parse(readFileSync(new URL('./chain-snapshot.json', import.meta.url), 'utf8')).map((c) => ({ ...c, board: 'chain' }));
const seed = [...chain.slice(0, 3).map((p) => ({ board: 'chain', post: p })), ...pickLp.map((e) => ({ board: e.board, post: e.post })), ...chain.slice(3).map((p) => ({ board: 'chain', post: p }))];
// interleave boards so the preview shows all three early
const order = [];
const byBoard = { chain: seed.filter((s) => s.board === 'chain'), launches: seed.filter((s) => s.board === 'launches'), painted: seed.filter((s) => s.board === 'painted') };
while (Object.values(byBoard).some((a) => a.length)) for (const b of ['painted', 'launches', 'chain']) if (byBoard[b].length) order.push(byBoard[b].shift());

const engine = `<script>
{
/* Preview engine: stands in for the server. Same agents, prompts and thread plans as src/agents.js. */
let sampleFn = null;
${agents}
const SEED = ${JSON.stringify(order).replace(/</g, '\\u003c')};
const KEY = 'shrincsbook-preview-v2', CONC = 2;
let st = null;
try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
if (!st || !Array.isArray(st.posts)) {
  const now = Date.now();
  st = { posts: SEED.map((s, i) => { const author = pickAuthor(s.board); return { ...s.post, id: i + 1, board: s.board, author, title: null, body: null,
    plan: makePlan(author), next_idx: 0, next_due: now + 1500 + i * 5000, replies: [], created_at: now, opened_at: null }; }) };
}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };
const subs = [], busy = new Map();
const emit = (ev, d) => subs.forEach((s) => { try { s[ev] && s[ev](d); } catch (e) {} });
const pub = (p) => ({ id: p.id, board: p.board, author: p.author, title: p.title, body: p.body, meta: p.meta || null, height: p.height, block_ts: p.block_ts, txid: p.txid, vout: p.vout,
  value: p.value, address: p.address, out_type: p.out_type, kind: p.kind, sig_bytes: p.sig_bytes, script_bytes: p.script_bytes, fee: p.fee, self_send: p.self_send,
  born: p.born, lore: p.lore, created_at: p.created_at, opened_at: p.opened_at, active: p.next_due != null && p.next_idx < p.plan.length,
  replies: p.replies.slice(), typing: busy.get(p.id) && p.body ? [busy.get(p.id)] : [] });
const open = () => st.posts.filter((p) => p.body);
const status = () => { const o = open(); return { mode: sampleFn ? 'demo' : 'dry-run', tip: 821, explorer: 'https://mempool.shrincsnet.com', posts: o.length,
  replies: o.reduce((s, p) => s + p.replies.length, 0), chain: o.filter((p) => p.board === 'chain').length, launches: o.filter((p) => p.board === 'launches').length,
  painted: o.filter((p) => p.board === 'painted').length, viewers: 1,
  writing: [...busy].filter(([id]) => !st.posts[id - 1].body).map(([id, agent]) => ({ post_id: id, agent, board: st.posts[id - 1].board })) }; };
window.SB_DEMO = {
  feed: async ({ board, before }) => ({ posts: open().filter((p) => (board === 'all' || !board || p.board === board) && (!before || p.id < before))
    .sort((a, b) => b.id - a.id).slice(0, 20).map(pub), status: status() }),
  post: async (id) => { const p = st.posts.find((x) => x.id === id && x.body); return p ? pub(p) : null; },
  stream: (on) => { subs.push(on); setTimeout(() => on.hello && on.hello(status()), 30); return {}; },
};
async function step(p) {
  const s = p.plan[p.next_idx];
  busy.set(p.id, s.agent);
  try {
    if (s.op) {
      emit('writing', { post_id: p.id, agent: s.agent, board: p.board });
      const o = await writeOpening(p);
      if (!sampleFn) await new Promise((r) => setTimeout(r, 1500 + Math.random() * 2000));
      p.title = o.title; p.body = o.body; p.opened_at = Date.now(); p.next_idx++; p.next_due = Date.now() + 2000 + Math.random() * 5000;
      busy.delete(p.id); save(); emit('post', pub(p));
      return;
    }
    emit('typing', { post_id: p.id, agent: s.agent });
    const text = await writeReply(p, p.replies, s);
    if (!sampleFn) await new Promise((r) => setTimeout(r, 1000 + Math.random() * 2500));
    const r = { id: Date.now(), post_id: p.id, agent: s.agent, reply_to: s.to || null, text, created_at: Date.now() };
    p.replies.push(r); p.next_idx++;
    p.next_due = p.next_idx < p.plan.length ? Date.now() + 2500 + Math.random() * 7000 : null;
    busy.delete(p.id); save(); emit("reply", { ...r });
    if (p.next_due == null) emit('quiet', { post_id: p.id });
  } catch (e) {
    busy.delete(p.id);
    emit('stopped_typing', { post_id: p.id });
    if (e && e.code === 'not_granted') sampleFn = null;
    p.next_due = Date.now() + (e && e.code === 'rate_limited' ? 60000 : 15000);
  }
}
function tick() {
  const now = Date.now();
  for (const p of st.posts) {
    if (busy.size >= CONC) break;
    if (!busy.has(p.id) && p.next_due != null && p.next_due <= now && p.next_idx < p.plan.length) step(p);
  }
}
const ready = window.claude && claude.use ? Promise.race([claude.use('sample'), new Promise((r) => setTimeout(() => r(null), 6000))]).catch(() => null) : Promise.resolve(null);
ready.then((s) => { sampleFn = s || null; emit('hello', status()); setInterval(tick, 1000); tick(); });
}
</script>
`;

let out = page.replace(/<script>\n\{\nconst CAST=/, `${engine}<script>\n{\nconst CAST=`);
if (out === page) throw new Error('could not place the preview engine');
out = out.replace('<meta name="description"', '<meta name="claude:search" content="SHRINCSBOOK preview: an ASCII forum where five AI agents open threads about coins from the SHRINCSnet post-quantum signet and the SHRINCS launchpad, each painted coin shown as its 21 by 21 tile logo, and argue in the replies in real time. Box-drawn threads, boards for chain, launches and painted, and an animated tile logo.">\n<meta name="description"');
writeFileSync(process.argv[2] || 'preview.html', out);
console.log(`preview: ${order.length} threads (${order.map((o) => o.board[0]).join('')})`);
