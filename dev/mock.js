// Local stand-in for the SHRINCSnet explorer and the useshrincs.fun API: `node dev/mock.js` then run the server with
// SHRINCS_API=http://127.0.0.1:4545/api SHRINCS_LAUNCHPAD_API=http://127.0.0.1:4545/lp
import http from 'node:http';
import { blockTxs } from '../test/fixtures.js';
import { REAL } from './realcoins.js';
const txs = blockTxs();
http.createServer((req, res) => {
  const u = req.url, send = (b, t = 'application/json') => { res.writeHead(200, { 'content-type': t }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
  if (u === '/lp/coins') return send({ coins: REAL });
  if (u === '/api/blocks/tip/height') return send('821', 'text/plain');
  if (u.startsWith('/api/block-height/')) return send('00'.repeat(32), 'text/plain');
  if (/^\/api\/block\/0+$/.test(u)) return send({ tx_count: txs.length, timestamp: 1796878140 });
  if (/\/txs\/\d+$/.test(u)) return send(+u.split('/').pop() === 0 ? txs : []);
  res.writeHead(404); res.end();
}).listen(4545, () => console.log('mock on :4545'));
