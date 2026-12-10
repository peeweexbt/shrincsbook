import { EventEmitter } from 'node:events';
import { cfg, live } from './config.js';
import * as store from './db.js';
import * as chain from './chain.js';
import * as launchpad from './shrincs.js';
import { makePlan, revisit, writeOpening, writeReply, pickAuthor, between } from './agents.js';

export const bus = new EventEmitter();
bus.setMaxListeners(0);

export const status = { tip: null, processed: null, lastError: null, launchpad: null, startedAt: Date.now() };
const busy = new Set();

/** Queue a new thread. Its author writes the opening post when the scheduler reaches it; only then does it show on the board. */
function queueThread(p, i = 0) {
  const author = pickAuthor(p.board);
  return store.insertPost({ ...p, author, plan: makePlan(author), next_due: Date.now() + 2000 + i * between(cfg.staggerMs / 2, cfg.staggerMs * 1.5 + 1) });
}

// ---------- SHRINCSnet block watcher ----------
export async function processBlock(height) {
  const hash = await chain.blockHash(height);
  const info = await chain.blockInfo(hash);
  const txs = await chain.sampleTxs(hash, info.tx_count);
  const coins = chain.coinsFrom(txs, height, info.timestamp);
  const top = chain.pickTop(coins, cfg.postsPerBlock);
  const made = [];
  top.forEach((c, i) => {
    const { born, lore } = chain.describe(c);
    const id = queueThread({ ...c, board: 'chain', born, lore }, i);
    if (id) made.push(id);
  });
  bus.emit('block', { height, hash, tx_count: info.tx_count, timestamp: info.timestamp, sampled: txs.length, threads: made.length });
  return made;
}

async function watchChain() {
  try {
    const tip = await chain.tipHeight();
    status.tip = tip;
    let last = Number(store.getState('last_height'));
    if (!last) last = tip - cfg.backfillBlocks;
    for (let h = last + 1, n = 0; h <= tip && n < 3; h++, n++) {
      const ids = await processBlock(h);
      store.setState('last_height', h);
      status.processed = h;
      console.log(`block ${h}: ${ids.length} threads queued`);
    }
    status.lastError = null;
  } catch (e) {
    status.lastError = String(e.message || e);
    console.error('chain:', status.lastError);
  }
  setTimeout(watchChain, cfg.pollMs);
}

// ---------- SHRINCS launchpad watcher ----------
export async function pollLaunchpad(coins) {
  const evs = launchpad.events(coins || (await launchpad.fetchCoins()));
  const queue = [];
  if (!store.getState('launchpad_init')) {
    // first run: open threads for the latest few, remember the rest as already seen
    const latest = (board, n) => evs.filter((e) => e.board === board).slice(-n);
    queue.push(...latest('painted', cfg.shrincsBackfillPainted), ...latest('launches', cfg.shrincsBackfillLaunches));
    for (const e of evs) if (!queue.includes(e)) store.markSeen(e.key);
    store.setState('launchpad_init', Date.now());
  } else {
    queue.push(...evs.filter((e) => !store.isSeen(e.key)).slice(0, cfg.shrincsMaxPerPoll));
  }
  queue.sort((a, b) => a.when - b.when);
  let n = 0;
  for (const e of queue) {
    store.markSeen(e.key);
    if (queueThread({ ...e.post, board: e.board }, n)) n++;
  }
  status.launchpad = { coins: evs.filter((e) => e.board === 'launches').length, painted: evs.filter((e) => e.board === 'painted').length, at: Date.now() };
  return n;
}

async function watchLaunchpad() {
  try {
    const n = await pollLaunchpad();
    if (n) console.log(`launchpad: ${n} threads queued`);
  } catch (e) {
    status.lastError = String(e.message || e);
    console.error('launchpad:', status.lastError);
  }
  setTimeout(watchLaunchpad, cfg.shrincsPollMs);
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
    if (live()) store.logCall();
    if (step.op) {
      bus.emit('writing', { post_id: row.id, agent: step.agent, board: row.board });
      const { title, body } = await writeOpening(row);
      if (!live()) await sleep(between(1500, 4000));
      store.openThread(row.id, title, body);
      store.advance(row.id, row.next_idx + 1, Date.now() + between(cfg.delayMinMs, cfg.delayMaxMs));
      bus.emit('post', publicPost(store.getPost(row.id)));
      return;
    }
    bus.emit('typing', { post_id: row.id, agent: step.agent });
    const thread = store.getReplies(row.id);
    const text = await writeReply(row, thread, step);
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
    console.error(`thread ${row.id}:`, status.lastError);
    bus.emit('stopped_typing', { post_id: row.id });
    if (e.status === 'refusal') {
      // skip a step the model declines rather than retrying it forever
      const plan2 = JSON.parse(row.plan);
      if (plan2[row.next_idx]?.op) store.delay(row.id, null);
      else store.advance(row.id, row.next_idx + 1, Date.now() + between(cfg.delayMinMs, cfg.delayMaxMs));
    } else {
      const backoff = e.status === 429 || e.status === 529 ? 90_000 : e.status === 'empty' ? 10_000 : 30_000;
      store.delay(row.id, Date.now() + backoff);
    }
  } finally {
    busy.delete(row.id);
  }
}

function tick() {
  if (busy.size < cfg.concurrency) {
    for (const row of store.duePosts(Date.now(), cfg.concurrency + busy.size)) {
      if (busy.size >= cfg.concurrency) break;
      if (!busy.has(row.id)) runStep(row);
    }
  }
  setTimeout(tick, 1000);
}

/** Threads written by the offline voices (before an API key was set) are cleared once agents go live, so the forum starts clean. */
function clearDryRun() {
  if (!live()) { store.setState('dry_run_used', 1); return; }
  if (store.getState('dry_run_used') || !store.getState('reset_v3')) {
    store.resetForum();
    store.setState('reset_v3', Date.now());
    console.log('cleared dry-run and empty threads: starting the forum fresh');
  }
}

export function start() {
  clearDryRun();
  console.log(`SHRINCSBOOK engine: ${live() ? 'live agents' : 'DRY RUN (no ANTHROPIC_API_KEY)'} · ${cfg.postsPerBlock} chain threads/block · launchpad ${cfg.shrincsEnabled ? 'on' : 'off'} · db ${cfg.dbPath}`);
  watchChain();
  if (cfg.shrincsEnabled) watchLaunchpad();
  tick();
}

export function publicPost(p) {
  if (!p) return p;
  const { active, ...rest } = p;
  return { ...rest, active: Boolean(active), replies: p.replies || store.getReplies(p.id), typing: [] };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
