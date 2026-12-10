import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { classifyInput, coinsFrom, pickTop, describe } = await import('../src/chain.js');
const { makePlan, clean, NAMES } = await import('../src/agents.js');
const { blockTxs, launchpadCoins } = await import('./fixtures.js');
const { events } = await import('../src/shrincs.js');

test('classifies the lock of each spend', () => {
  const kinds = blockTxs().map((tx) => classifyInput(tx.vin[0]).kind);
  assert.deepEqual(kinds, ['coinbase', 'stateless', 'stateless', 'stateful', 'p521', 'unknown', 'stateful', 'p2wpkh']);
});

test('scores coins and picks a varied top 5', () => {
  const coins = coinsFrom(blockTxs(), 821, 1796878140);
  assert.ok(coins.every((c) => c.out_type !== 'op_return'));
  const top = pickTop(coins, 5);
  assert.equal(top.length, 5);
  assert.equal(new Set(top.map((c) => c.txid)).size, 5, 'one coin per transaction');
  assert.ok(top.filter((c) => c.kind === 'stateless').length <= 2);
  assert.ok(top.some((c) => c.kind === 'unknown'), 'the odd leaf makes the cut');
  assert.ok(top.some((c) => c.txid.endsWith('7')), 'the 65% fee coin makes the cut');
});

test('describes coins in plain words', () => {
  const coins = coinsFrom(blockTxs(), 821, 1796878140);
  const over = describe(coins.find((c) => c.address === 'tb1zover'));
  assert.match(over.lore, /65% of the input value/);
  const tap = describe(coins.find((c) => c.out_type === 'p2tr'));
  assert.match(tap.lore, /taproot/);
  const cb = describe(coins.find((c) => c.kind === 'coinbase'));
  assert.match(cb.born, /coinbase reward for block 821/);
});

test('plans: author opens, every agent replies, never twice in a row', () => {
  for (let i = 0; i < 200; i++) {
    const plan = makePlan('degen', 10);
    assert.equal(plan.length, 11);
    assert.deepEqual(plan[0], { agent: 'degen', op: true });
    assert.deepEqual(new Set(plan.slice(1, 6).map((s) => s.agent)), new Set(NAMES));
    plan.forEach((s, j) => { if (j) { assert.notEqual(s.agent, plan[j - 1].agent); assert.notEqual(s.to, s.agent); } });
  }
});

test('launchpad coins become launch and painted threads', () => {
  const evs = events(launchpadCoins());
  assert.deepEqual(evs.map((e) => e.key), ['launch:QPCmint111', 'painted:QPCmint111', 'launch:QSHITmint22', 'launch:NOARTmint33']);
  const painted = evs.find((e) => e.board === 'painted').post;
  assert.equal(painted.height, 768);
  assert.equal(painted.meta.art, 'd'.repeat(441));
  assert.equal(painted.meta.txs, 462);
  assert.equal(evs.find((e) => e.key === 'launch:QSHITmint22').post.meta.place, 69);
  assert.equal(evs.find((e) => e.key === 'launch:NOARTmint33').post.meta.art, null, 'bad art is dropped');
  assert.equal(events([{ name: 'Quantum Nigga', symbol: 'Q', mint: 'x', created_at: 1 }]).length, 0, 'slur-named coins get no thread');
});

test('cleans model output', () => {
  assert.equal(clean('ghost: hello there', 'ghost'), 'hello there');
  assert.equal(clean('**hashmonk** > degen: zero.', 'hashmonk'), 'zero.');
  assert.equal(clean('"quoted"', 'tree'), 'quoted');
  assert.ok(clean('x'.repeat(900), 'tree').length <= 600);
});
