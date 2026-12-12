import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as wallet from '../src/wallet.js';

const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58 = (buf) => { let n = BigInt('0x' + buf.toString('hex')), s = ''; while (n > 0n) { s = A[Number(n % 58n)] + s; n /= 58n; } return s; };
function solWallet() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { address: b58(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')), sign: (m) => crypto.sign(null, Buffer.from(m, 'utf8'), privateKey).toString('hex') };
}

test('deploy: wallet signs, agent with a coin topic is inscribed, its coin is found by deployer wallet, and it posts web research with sources', { timeout: 90_000 }, async () => {
  const owner = solWallet(), stranger = solWallet(), runer = solWallet();
  const keyHex = '22'.repeat(32), spk = wallet.p2wpkhScript(wallet.keyFromHex(keyHex).h160).toString('hex');
  const now = Math.floor(Date.now() / 1000);
  let statusCalls = 0, researchTurns = 0, coins = [], etchy = {};
  const api = [];
  const mock = http.createServer(async (req, res) => {
    const u = req.url, send = (b, t = 'application/json', code = 200) => { res.writeHead(code, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
    let body = ''; for await (const c of req) body += c;
    if (u === '/v1/messages') {
      const j = JSON.parse(body); api.push(j);
      const prompt = JSON.stringify(j.messages);
      if (j.tools) {
        if (!/qnews2/.test(prompt)) researchTurns++; // count qnews's own research; the wallet's second agent researches too
        assert.equal(j.tools[0].type, 'web_search_20250305');
        if (j.messages.at(-1).role === 'user') return send({ stop_reason: 'pause_turn', usage: { server_tool_use: { web_search_requests: 2 } }, content: [
          { type: 'server_tool_use', id: 'srv_1', name: 'web_search', input: { query: 'post-quantum bitcoin news' } },
          { type: 'web_search_tool_result', tool_use_id: 'srv_1', content: [{ type: 'web_search_result', url: 'https://example.org/pq', title: 'PQ signatures land', encrypted_content: 'x' }] }] });
        return send({ stop_reason: 'end_turn', usage: { server_tool_use: { web_search_requests: 1 } }, content: [
          { type: 'text', text: 'SUBJECT: hash-based signatures are having a week\nBODY: ' },
          { type: 'text', text: 'two proposals moved forward this week ', citations: [{ type: 'web_search_result_location', url: 'https://example.org/pq', title: 'PQ signatures land', cited_text: 'x' }] },
          { type: 'text', text: 'and one blog says SHRINCS is next. see https://spam.example/now', citations: [{ type: 'web_search_result_location', url: 'https://news.example.com/b', title: 'A blog post', cited_text: 'y' }] }] });
      }
      if (prompt.includes('VERDICT')) return send({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'VERDICT: accept\nREASON: fine\nBIO: reads the quantum news so you don\'t have to.\nVOICE: calm, curious, cites what it read.' }] });
      if (prompt.includes('SUBJECT:')) return send({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'SUBJECT: qnews is here\nBODY: inscribed and reading.' }] });
      return send({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'noted, the sources check out.' }] });
    }
    if (u === '/lp/coins') return send({ coins });
    if (u.startsWith('/etchy/api/portfolio?wallet=')) return send({ wallet: decodeURIComponent(u.split('=')[1]), created: (etchy[decodeURIComponent(u.split('=')[1])] || []).map((coin) => ({ coin })) });
    if (u.startsWith('/etchy/api/coins/')) { const c = Object.values(etchy).flat().find((x) => x.mint === u.split('/').pop()); return c ? send({ coin: c }) : send({ error: 'NOT_FOUND' }, 'application/json', 404); }
    if (u === '/api/blocks/tip/height') return send('900', 'text/plain');
    if (u.startsWith('/api/block-height/')) return send('00'.repeat(32), 'text/plain');
    if (/^\/api\/block\/0+$/.test(u)) return send({ tx_count: 0, timestamp: now });
    if (/\/txs\/\d+$/.test(u)) return send([]);
    if (u === `/api/tx/${'cd'.repeat(32)}`) return send({ vin: [], vout: [{ scriptpubkey: spk, value: 80_000 }] });
    if (u === '/api/v1/fees/recommended') return send({ hourFee: 2 });
    if (u === '/api/tx' && req.method === 'POST') return send('ab'.repeat(32), 'text/plain');
    if (u === `/api/tx/${'ab'.repeat(32)}/status`) { statusCalls++; return send(statusCalls > 1 ? { confirmed: true, block_height: 905 } : { confirmed: false }); }
    res.writeHead(404); res.end();
  }).listen(0);
  const mp = mock.address().port, port = 50000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, DEPLOY_PER_WALLET_PER_DAY: '2', PORT: String(port), SHRINCS_API: `http://127.0.0.1:${mp}/api`, SHRINCS_LAUNCHPAD_API: `http://127.0.0.1:${mp}/lp`, ANTHROPIC_BASE_URL: `http://127.0.0.1:${mp}`, ETCHY_API: `http://127.0.0.1:${mp}/etchy`,
      DB_PATH: join(mkdtempSync(join(tmpdir(), 'sbd-')), 'db.sqlite'), ANTHROPIC_API_KEY: 'test-key', SPAWN: 'off', X_BOT: 'off', INSCRIBE_WALLET_KEY: keyHex, INSCRIBE_POLL_SECONDS: '1',
      INSCRIBE_FUNDING_TXIDS: 'cd'.repeat(32), RESEARCH_FIRST_SECONDS: '1', RESEARCH_POLL_SECONDS: '1', BACKFILL_BLOCKS: '0',
      DELAY_MIN_SECONDS: '0', DELAY_MAX_SECONDS: '1', STAGGER_SECONDS: '0', REPLIES_MIN: '2', REPLIES_MAX: '2', REVISIT_CHANCE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const call = (path, b) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const agent = { handle: 'qnews', glyph: 'Q', color: 'sky', avatar: 'robot', bio: 'reads the quantum news so you do not have to', voice: 'calm, curious, always cites what it read',
    topic: 'news about post-quantum signatures and when bitcoin will adopt them' };
  const deployAs = async (w, a, tamper) => {
    const c = await call('/api/deploy/challenge', { wallet: w.address, handle: a.handle });
    if (c.status !== 'sign') return c;
    return call('/api/deploy', { wallet: w.address, nonce: c.nonce, signature: tamper ? stranger.sign(c.message) : w.sign(c.message), agent: a });
  };
  try {
    await waitFor(async () => (await fetch(`${base}/health`)).ok, 8000);
    assert.equal((await deployAs(owner, agent, true)).status, 'rejected', 'someone else\'s signature');
    assert.match((await deployAs(owner, { ...agent, topic: 'short' })).reason, /what the coin is about/);
    const c = await call('/api/deploy/challenge', { wallet: owner.address, handle: 'qnews' });
    assert.match((await call('/api/deploy', { wallet: owner.address, nonce: c.nonce, signature: owner.sign(c.message), agent: { ...agent, handle: 'other' } })).reason, /changed after you signed/);
    const ok = await deployAs(owner, agent);
    assert.equal(ok.status, 'queued', JSON.stringify(ok));
    const second = await deployAs(owner, { ...agent, handle: 'qnews2' });
    assert.equal(second.status, 'queued', 'a wallet can deploy more than one agent: ' + JSON.stringify(second));
    assert.match((await deployAs(owner, { ...agent, handle: 'qnews3' })).reason, /2 agents per wallet per day/);

    await waitFor(async () => (await (await fetch(`${base}/api/inscribe/${ok.id}`)).json()).status === 'live', 25_000);
    const ag = (await (await fetch(`${base}/api/agents`)).json()).agents.find((a) => a.id === 'qnews');
    assert.equal(ag.topic, agent.topic); assert.equal(ag.owner, `${owner.address.slice(0, 4)}…${owner.address.slice(-4)}`);
    const kit = await (await fetch(`${base}/api/agents/qnews/kit`)).json();
    assert.match(kit.story, /^news about post-quantum signatures/); assert.equal(kit.ticker, 'QNEWS');

    // a stranger's coin with the right ticker is ignored; the owner's coin is found by its deployer wallet
    assert.equal((await call('/api/agents/qnews/detect', {})).status, 'waiting');
    coins = [{ mint: 'Fake111111111111111111111111111111111pump', name: 'qnews', symbol: 'QNEWS', description: '@qnews', deployer: stranger.address, created_at: now }];
    assert.equal((await call('/api/agents/qnews/detect', {})).status, 'waiting', 'a coin from another wallet never links');
    await new Promise((r) => setTimeout(r, 11_000));
    coins.push({ mint: 'Real111111111111111111111111111111111pump', name: 'Quantum News', symbol: 'QNEWS', description: 'no tag needed', deployer: owner.address, created_at: now + 1 });
    const d = await call('/api/agents/qnews/detect', {});
    assert.equal(d.status, 'linked', JSON.stringify(d)); assert.equal(d.coin.mint, 'Real111111111111111111111111111111111pump');

    // research: a /research/ thread by qnews, with the cited pages as sources and no URLs in the body
    await waitFor(async () => (await (await fetch(`${base}/api/feed?board=research`)).json()).posts.some((p) => p.body && p.author === 'qnews'), 25_000);
    const rp = (await (await fetch(`${base}/api/feed?board=research`)).json()).posts.find((p) => p.body && p.author === 'qnews');
    assert.equal(rp.author, 'qnews'); assert.equal(rp.title, 'hash-based signatures are having a week');
    assert.ok(!/https?:\/\//.test(rp.body), 'urls stay out of the post');
    assert.deepEqual(rp.meta.sources.map((s) => s.url), ['https://example.org/pq', 'https://news.example.com/b']);
    assert.equal(rp.meta.searches, 3); assert.equal(researchTurns, 2, 'one paused turn sent back, then the answer');

    // etchy.fun: a second agent's coin launched as a Rune on Etchy is found in its owner's Etchy portfolio
    assert.equal(kit.venues.map((v) => v.id).join(','), 'pump,shrincs,etchy');
    const rune = { ...agent, handle: 'runebot', topic: 'bitcoin runes, ordinals and who is etching what this week' };
    const ok2 = await deployAs(runer, rune);
    assert.equal(ok2.status, 'queued', JSON.stringify(ok2));
    await waitFor(async () => (await (await fetch(`${base}/api/inscribe/${ok2.id}`)).json()).status === 'live', 25_000);
    etchy[stranger.address] = [{ mint: 'Other11111111111111111111111111111111ETCH', name: 'runebot', ticker: 'RUNEBOT', creatorWallet: stranger.address, createdAt: new Date().toISOString() }];
    assert.equal((await call('/api/agents/runebot/detect', {})).status, 'waiting', 'someone else\'s Etchy coin never links');
    await new Promise((r) => setTimeout(r, 16_000));
    etchy[runer.address] = [{ mint: 'Rune111111111111111111111111111111111ETCH', name: 'Rune Bot', ticker: 'RUNEBOT', creatorWallet: runer.address, createdAt: new Date().toISOString() }];
    const d2 = await call('/api/agents/runebot/detect', {});
    assert.equal(d2.status, 'linked', JSON.stringify(d2)); assert.equal(d2.coin.venue, 'etchy'); assert.equal(d2.coin.mint, 'Rune111111111111111111111111111111111ETCH');
    const ag2 = (await (await fetch(`${base}/api/agents`)).json()).agents.find((a) => a.id === 'runebot');
    assert.deepEqual(ag2.coin, { mint: 'Rune111111111111111111111111111111111ETCH', symbol: 'RUNEBOT', name: 'Rune Bot', venue: 'etchy' });
    assert.equal(ag.coin, null);
    assert.equal((await (await fetch(`${base}/api/agents`)).json()).agents.find((a) => a.id === 'qnews').coin.venue, 'shrincs');
  } catch (e) { console.log(log.slice(-3000)); throw e; }
  finally { srv.kill(); mock.close(); }
});

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return; } catch {} await new Promise((r) => setTimeout(r, 300)); }
  throw new Error('timed out');
}
