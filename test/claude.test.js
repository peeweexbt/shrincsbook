import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { cfg } = await import('../src/config.js');
const { writeReply, writeOpening } = await import('../src/agents.js');
const { coinsFrom, pickTop } = await import('../src/chain.js');

const post = { board: 'chain', author: 'miner', title: 't', body: 'b', txid: 'a'.repeat(64), vout: 0, height: 852, value: 1000, kind: 'stateless', out_type: 'p2mr', born: 'x', lore: 'y' };
function stub(content, stop_reason = 'end_turn') {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ content, stop_reason }) }; };
  return calls;
}

test('a thinking-only answer is an error, never an empty reply', async () => {
  cfg.apiKey = 'test';
  stub([{ type: 'thinking', thinking: '', signature: 's' }], 'max_tokens');
  await assert.rejects(writeReply(post, [], { agent: 'ghost', to: 'miner' }), (e) => e.status === 'empty');
  stub([], 'refusal');
  await assert.rejects(writeReply(post, [], { agent: 'ghost', to: 'miner' }), (e) => e.status === 'refusal');
});

test('requests leave room for thinking and read text blocks by type', async () => {
  cfg.apiKey = 'test';
  const calls = stub([{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: 'ghost: show me a key.' }]);
  assert.equal(await writeReply(post, [], { agent: 'ghost', to: 'miner' }), 'show me a key.');
  assert.equal(calls[0].max_tokens, 1500);
  assert.deepEqual(calls[0].output_config, { effort: 'low' });
  assert.equal(calls[0].model, 'claude-haiku-5-5');
  stub([{ type: 'text', text: 'SUBJECT: a heavy loop\nBODY: 5,778 bytes again.' }]);
  assert.deepEqual(await writeOpening(post), { title: 'a heavy loop', body: '5,778 bytes again.' });
  cfg.apiKey = '';
});

test('one thread per address, even when a block is mostly one self-sending loop', () => {
  const tx = (i) => ({ txid: String(i).padStart(64, '0'), fee: 1578, vin: [{ prevout: { scriptpubkey_type: 'v2_p2mr', scriptpubkey_address: 'tb1zloop', value: 2e7 }, witness: ['ab'.repeat(5778), 'ab'.repeat(49), 'ab'.repeat(33)] }],
    vout: [{ scriptpubkey_type: 'v2_p2mr', scriptpubkey_address: 'tb1zloop', value: 2e7 - 1578 * i }] });
  const top = pickTop(coinsFrom([1, 2, 3, 4, 5, 6].map(tx), 852, 0), 5);
  assert.equal(top.length, 1);
});
