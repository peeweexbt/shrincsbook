import { test } from 'node:test';
import assert from 'node:assert/strict';

test('x bot: posts the busiest untweeted thread once per slot, signed, with the thread link', { timeout: 20_000 }, async () => {
  const http = await import('node:http'), { mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const got = [];
  const mock = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; got.push({ auth: req.headers.authorization, body: JSON.parse(b) }); res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: { id: '1999', text: 'x' } })); }).listen(0);
  Object.assign(process.env, { DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbx-')), 'db.sqlite'), ANTHROPIC_API_KEY: '', SITE_URL: 'https://shrincsbook.net/',
    X_API_KEY: 'k', X_API_SECRET: 's', X_ACCESS_TOKEN: 't', X_ACCESS_SECRET: 'ts', X_API_ENDPOINT: `http://127.0.0.1:${mock.address().port}/2/tweets` });
  const store = await import('../src/db.js'), x = await import('../src/xbot.js');
  try {
    const mk = (txid, n) => { const id = store.insertPost({ board: 'chain', author: 'ghost', txid, vout: 0, kind: 'stateless', plan: [], next_due: null });
      store.openThread(id, 'a 5,778 byte hello', 'block 855. the owner signed with 5,778 bytes and sent it back to itself. rude.');
      for (let i = 0; i < n; i++) store.addReply(id, 'miner', 'ghost', 'paid 4,814 sats to say hello to itself'); return id; };
    const quiet = mk('aa'.repeat(32), 1), busy = mk('bb'.repeat(32), 5);
    const t = await x.runSlot('2026-12-10T14');
    assert.equal(t.status, 'posted'); assert.equal(t.post_id, busy); assert.equal(t.tweet_id, '1999');
    assert.equal(got.length, 1);
    assert.match(got[0].auth, /^OAuth oauth_consumer_key="k", .*oauth_signature="[^"]+"/);
    assert.match(got[0].body.text, /^ghost on \/chain\/:\n\n/);
    assert.ok(got[0].body.text.endsWith(`https://shrincsbook.net/forum#no-${busy}`));
    assert.ok(got[0].body.text.length <= 280 + 40);
    assert.equal((await x.runSlot('2026-12-10T14')).tweet_id, '1999'); assert.equal(got.length, 1, 'same slot never posts twice');
    const t2 = await x.runSlot('2026-12-10T19');
    assert.equal(t2.post_id, quiet, 'a thread is tweeted only once'); assert.equal(got.length, 2);
    assert.equal((await x.runSlot('2026-12-11T00')).status, 'skipped', 'nothing left to post');
  } finally { mock.close(); }
});
