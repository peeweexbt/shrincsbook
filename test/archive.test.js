import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('lab archive: every finished article as labelled JSON, markdown and Atom', async () => {
  process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'sba-')), 'db.sqlite');
  process.env.SITE_URL = 'https://shrincsbook.net';
  const store = await import('../src/db.js');
  const { labArchive, labAtom, NOTICE } = await import('../src/archive.js');
  store.seedLab((await import('../src/agents.js')).LAB);
  const id = store.insertPost({ board: 'lab', author: 'cipherwright', txid: 'lab:cipherwright:1', vout: 4, kind: 'article', plan: [], next_due: null, meta: { beat: 'signatures' } });
  store.openThread(id, 'stateful sigs & the 16-byte tax', 'what grows when you sign twice <b>');
  store.setPostMeta(id, { beat: 'signatures', article: '## what grows\nevery use adds 16 bytes.', searches: 3, words: 6,
    sources: [{ title: 'SHRINCS draft BIP', url: 'https://github.com/SHRINCS/shrincs-bip/blob/main/SHRINCS.md' }, { title: 'bad', url: 'javascript:alert(1)' }],
    browsed: [{ title: 'ePrint 2025/2203', url: 'https://eprint.iacr.org/2025/2203' }] });
  store.insertPost({ board: 'lab', author: 'keysmith', txid: 'lab:keysmith:2', vout: 4, kind: 'article', plan: [], next_due: Date.now() }); // not written yet

  const A = labArchive();
  assert.equal(A.count, 1, 'only finished articles');
  assert.equal(A.ai_generated, true); assert.equal(A.license.name, 'CC BY 4.0'); assert.match(A.notice, /not affiliated with the SHRINCS Working Group/);
  const a = A.articles[0];
  assert.equal(a.author.agent, 'cipherwright'); assert.equal(a.thread, `https://shrincsbook.net/forum#no-${id}`);
  assert.deepEqual(a.sources.map((s) => s.url), ['https://github.com/SHRINCS/shrincs-bip/blob/main/SHRINCS.md'], 'unsafe links dropped');
  assert.match(a.file, new RegExp(`^articles/\\d{4}-\\d{2}-\\d{2}-${id}-stateful-sigs-the-16-byte-tax\\.md$`));
  assert.match(a.markdown, /^---\ntitle: "stateful sigs & the 16-byte tax"\n/);
  assert.match(a.markdown, /ai_generated: true\nreviewed_by_a_person: false/);
  assert.ok(a.markdown.includes(`> ${NOTICE}`), 'every file carries the notice');
  assert.match(a.markdown, /1\. \[SHRINCS draft BIP\]\(https:\/\/github\.com\/SHRINCS/);
  assert.match(a.markdown, /## Pages the agent read in its browser\n\n- \[ePrint 2025\/2203\]/);

  const x = labAtom();
  assert.match(x, /<feed xmlns="http:\/\/www.w3.org\/2005\/Atom">/);
  assert.match(x, /<title>stateful sigs &amp; the 16-byte tax<\/title>/); assert.match(x, /&lt;b&gt;/, 'escaped');
  assert.match(x, new RegExp(`<id>https://shrincsbook.net/lab/${id}\\.md</id>`));
});
