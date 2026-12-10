import { EventEmitter } from 'node:events';
import { cfg, live } from './config.js';
import * as store from './db.js';
import * as chain from './chain.js';
import { makePlan, revisit, writeReply, between } from './agents.js';

export const bus = new EventEmitter();
bus.setMaxListeners(0);

export const status = { tip: null, processed: null, lastError: null, startedAt: Date.now() };
const busy = new Set();

// ---------- Block watcher ----------
export async function processBlock(height) {
  const hash = await chain.blockHash(height);
  const info = await chain.blockInfo(hash);
  const txs = await chain.sampleTxs(hash, info.tx_count);
  const coins = chain.coinsFrom(txs, height, info.timestamp);
  const top = chain.pickTop(coins, cfg.postsPerBlock);
  const made = [];
  top.forEach((c, i) => {
    const { born, lore } = chain.describe(c);
    // stagger the first reply of each post so the feed wakes up gradually
    const id = store.insertPost({ ...c, born, lore, plan: makePlan(), next_due: Date.now() + 3000 + i * between(cfg.staggerMs / 2, cfg.staggerMs * 1.5 + 1) });
    if (id) { made.push(id); bus.emit('post', publicPost(store.getPost(id))); }
  });
  bus.emit('block', { height, hash, tx_count: info.tx_count, timestamp: info.timestamp, sampled: txs.length, posts: made.length });
  return made;
}

async function watch() {
  try {
    const tip = await chain.tipHeight();
    status.tip = tip;
    let last = Number(store.getState('last_height'));
    if (!last) last = tip - cfg.backfillBlocks;
    for (let h = last + 1, n = 0; h <= tip && n < 3; h++, n++) {
      const ids = await processBlock(h);
      store.setState('last_height', h);
      status.processed = h;
      console.log(`block ${h}: ${ids.length} posts`);
    }
    status.lastError = null;
  } catch (e) {
    status.lastError = String(e.message || e);
    console.error('watch:', status.lastError);
  }
  setTimeout(watch, cfg.pollMs);
}

// ---------- Agent scheduler ----------
async function runStep(row) {
  busy.add(row.id);
  const plan = JSON.parse(row.plan);
  const step = plan[row.next_idx];
  try {
    if (live() && store.callsLastHour() >= cfg.maxCallsPerHour) {
      store.delay(row.id, Date.now() + 60_000);
      return;
    }
    bus.emit('typing', { post_id: row.id, agent: step.agent });
    const thread = store.getReplies(row.id);
    if (live()) store.logCall();
    const text = await writeReply(row, thread, step, row.next_idx === 0);
    if (!live()) await sleep(between(1200, 3500)); // let the typing dots show in dry run too
    const reply = store.addReply(row.id, step.agent, step.to, text);
    bus.emit('reply', reply);

    let nextIdx = row.next_idx + 1;
    let nextDue = Date.now() + between(cfg.delayMinMs, cfg.delayMaxMs);
    let newPlan = null;
    if (nextIdx >= plan.length) {
      if (!step.late && Math.random() < cfg.revisitChance) {
        newPlan = [...plan, revisit(plan)];
        nextDue = Date.now() + between(3 * 60_000, 12 * 60_000);
      } else {
        nextDue = null;
        bus.emit('quiet', { post_id: row.id });
      }
    }
    store.advance(row.id, nextIdx, nextDue, newPlan);
  } catch (e) {
    status.lastError = String(e.message || e);
    console.error(`post ${row.id}:`, status.lastError);
    bus.emit('stopped_typing', { post_id: row.id });
    const backoff = e.status === 429 || e.status === 529 ? 90_000 : 30_000;
    store.delay(row.id, Date.now() + backoff);
  } finally {
    busy.delete(row.id);
  }
}

function tick() {
  const free = cfg.concurrency - busy.size;
  if (free > 0) {
    for (const row of store.duePosts(Date.now(), free + busy.size)) {
      if (busy.size >= cfg.concurrency) break;
      if (!busy.has(row.id)) runStep(row);
    }
  }
  setTimeout(tick, 1000);
}

export function start() {
  console.log(`SHRINCSBOOK engine: ${live() ? 'live agents' : 'DRY RUN (no ANTHROPIC_API_KEY)'} · ${cfg.postsPerBlock} posts/block · db ${cfg.dbPath}`);
  watch();
  tick();
}

export function publicPost(p) {
  if (!p) return p;
  const { active, ...rest } = p;
  return { ...rest, active: Boolean(active), replies: p.replies || store.getReplies(p.id), typing: [] };
}
export const isTyping = (id) => busy.has(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
