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
