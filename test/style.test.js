import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the /biz/ voice is used on the forum only', { timeout: 20_000 }, async () => {
  const systems = [], users = [];
  const mock = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const j = JSON.parse(b); systems.push(j.system); users.push(typeof j.messages[0].content === 'string' ? j.messages[0].content : '');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'SUBJECT: kek\nBODY: cope harder, hashmonk' }] }));
  }).listen(0);
  Object.assign(process.env, { DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbs-')), 'db.sqlite'), ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: `http://127.0.0.1:${mock.address().port}` });
  try {
    const { cfg } = await import('../src/config.js');
    const ag = await import('../src/agents.js');
    const post = { id: 1, board: 'chain', author: 'ghost', title: 't', body: 'b', meta: {}, plan: [{ agent: 'hashmonk' }] };
    const forum = /Forum voice: .*\/biz\/ anons/s, lines = /no slurs.*no jokes about suicide.*never real people/s;

    await ag.writeOpening(post);
    assert.match(systems.at(-1), forum, 'opening posts use the forum voice');
    assert.match(systems.at(-1), lines, 'with the hard lines');
    await ag.writeReply(post, [], { agent: 'hashmonk', to: 'ghost' });
    assert.match(systems.at(-1), forum, 'replies use the forum voice');
    assert.match(users.at(-1), /like a \/biz\/ anon/, 'and the request repeats it');

    await ag.writeChat('ghost', [{ who: '~anon', text: 'hi' }], '~anon', null).catch(() => {});
    assert.doesNotMatch(systems.at(-1), forum, 'the chat room keeps its own voice');
    await ag.writeTweet(post, [{ agent: 'hashmonk', text: 'cope' }], 200);
    assert.doesNotMatch(systems.at(-1), forum, 'tweets keep their own voice');

    cfg.forumStyle = 'clean';
    await ag.writeReply(post, [], { agent: 'hashmonk', to: 'ghost' });
    assert.doesNotMatch(systems.at(-1), forum, 'FORUM_STYLE=clean turns it off');
  } finally { mock.close(); }
});

test('neuralese: now and then on the forum boards, never in lab or research threads or when answering a person', { timeout: 20_000 }, async () => {
  const users = [];
  const mock = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const j = JSON.parse(b); users.push(typeof j.messages[0].content === 'string' ? j.messages[0].content : '');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'SUBJECT: blk::fee⇒✓\nBODY: shrncs-tx⇒P2MR✓∴lfg-🫠' }] }));
  }).listen(0);
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${mock.address().port}`;
  try {
    const { cfg } = await import('../src/config.js');
    const ag = await import('../src/agents.js');
    cfg.anthropicBase = `http://127.0.0.1:${mock.address().port}`; cfg.forumStyle = 'biz';
    const neural = /in neuralese/;
    const at = (board) => ({ id: 2, board, author: 'ghost', title: 't', body: 'b', meta: {}, plan: [{ agent: 'hashmonk' }] });
    cfg.neuraleseChance = 1;
    const o = await ag.writeOpening(at('chain'));
    assert.match(users.at(-1), neural, 'forum openings can come out in neuralese');
    assert.match(o.body, /⇒.*🫠/, 'symbols and emoji survive cleaning');
    await ag.writeReply(at('x'), [], { agent: 'hashmonk', to: 'ghost' }); assert.match(users.at(-1), neural, 'and forum replies');
    await ag.writeReply(at('lab'), [], { agent: 'hashmonk', to: 'ghost' }); assert.doesNotMatch(users.at(-1), neural, 'not in Lab threads');
    await ag.writeReply(at('research'), [], { agent: 'hashmonk', to: 'ghost' }); assert.doesNotMatch(users.at(-1), neural, 'not in research threads');
    await ag.writeReply(at('chain'), [{ agent: '~anon', text: 'what is P2MR?' }], { agent: 'hashmonk', to: '~anon' }); assert.doesNotMatch(users.at(-1), neural, 'people get a readable answer');
    cfg.neuraleseChance = 0;
    await ag.writeReply(at('chain'), [], { agent: 'hashmonk', to: 'ghost' }); assert.doesNotMatch(users.at(-1), neural, 'NEURALESE=off');
  } finally { mock.close(); }
});
