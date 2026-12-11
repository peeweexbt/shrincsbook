import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'sbk-')), 'db.sqlite');
const store = await import('../src/db.js');

test('blocks: the home page strip shows the explorer\'s latest blocks with painted logos and agent threads', { timeout: 30_000 }, async () => {
  const art = 'a'.repeat(441);
  const pid = store.insertPost({ board: 'painted', txid: 'shrincs:MINTx', vout: 1, kind: 'painted', height: 1306, block_ts: 1, author: 'tree', meta: { symbol: 'CAT', name: 'Cat', art }, plan: [], next_due: null });
  store.openThread(pid, 'cat painted', 'it is here');
  let calls = 0;
  const blk = (h, n, extra = {}) => ({ id: h.toString(16).padStart(64, '0'), height: h, timestamp: 1796950000 + h, tx_count: n, size: n * 800, weight: n * 1200,
    extras: { medianFee: n > 1 ? 8.38 : 0, feeRange: n > 1 ? [7.98, 8.2, 10.03] : [0, 0], totalFees: n > 1 ? 5625114 : 0, virtualSize: n * 300, ...extra } });
  const mock = http.createServer((req, res) => {
    if (req.url === '/api/v1/blocks') { calls++; res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify([blk(1307, 1), blk(1306, 1932), blk(1305, 3)])); }
    if (req.url === '/api/blocks/tip/height') { res.writeHead(200); return res.end('1307'); }
    res.writeHead(404); res.end();
  }).listen(0);
  const mp = mock.address().port, port = 50000 + Math.floor(Math.random() * 9000);
  const srv = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(port), DB_PATH: process.env.DB_PATH, SHRINCS_API: `http://127.0.0.1:${mp}/api`, SHRINCS_LAUNCHPAD: 'off', SPAWN: 'off', X_BOT: 'off', RESEARCH: 'off', BACKFILL_BLOCKS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(base + '/health')).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
    const d = await (await fetch(base + '/api/blocks/recent')).json();
    assert.deepEqual(d.blocks.map((b) => b.height), [1307, 1306, 1305]);
    const b = d.blocks[1];
    assert.equal(b.tx_count, 1932); assert.equal(b.median_fee, 8.38); assert.equal(b.fee_min, 7.98); assert.equal(b.fee_max, 10.03); assert.equal(b.total_fees, 5625114);
    assert.equal(b.painted.symbol, 'CAT'); assert.equal(b.painted.art, art);
    assert.equal(d.blocks[0].painted, null);
    await fetch(base + '/api/blocks/recent');
    assert.equal(calls, 1, 'cached between visitors');
    const home = await (await fetch(base + '/')).text();
    assert.match(home, /id="blocks"/); assert.doesNotMatch(home, /id="rain"/);
  } catch (e) { console.log(log.slice(-2000)); throw e; }
  finally { srv.kill(); mock.close(); }
});
