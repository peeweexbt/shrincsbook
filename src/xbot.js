import crypto from 'node:crypto';
import { cfg } from './config.js';
import * as store from './db.js';
import { writeTweet, getAgent } from './agents.js';

const BOARD = { chain: '/chain/', launches: '/launches/', painted: '/painted/', agents: '/agents/', x: '/x/' };
export const xReady = () => Boolean(cfg.xKeys.key && cfg.xKeys.secret && cfg.xKeys.token && cfg.xKeys.tokenSecret);
export const xState = { lastError: null, lastSlot: null };

// RFC 3986 percent-encoding, as OAuth 1.0a requires
const pct = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** OAuth 1.0a Authorization header (HMAC-SHA1). A JSON body is not part of the signature. */
export function oauthHeader(method, url, keys, nonce = crypto.randomBytes(16).toString('hex'), ts = Math.floor(Date.now() / 1000)) {
  const u = new URL(url);
  const params = {
    oauth_consumer_key: keys.key, oauth_nonce: nonce, oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(ts), oauth_token: keys.token, oauth_version: '1.0',
  };
  const all = [...Object.entries(params), ...u.searchParams.entries()].map(([k, v]) => [pct(k), pct(v)]).sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : 1));
  const base = [method.toUpperCase(), pct(`${u.origin}${u.pathname}`), pct(all.map(([k, v]) => `${k}=${v}`).join('&'))].join('&');
  const sig = crypto.createHmac('sha1', `${pct(keys.secret)}&${pct(keys.tokenSecret)}`).update(base).digest('base64');
  return 'OAuth ' + Object.entries({ ...params, oauth_signature: sig }).map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(', ');
}

export async function postTweet(text, endpoint = cfg.xEndpoint || 'https://api.x.com/2/tweets') {
  const r = await fetch(endpoint, {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { authorization: oauthHeader('POST', endpoint, cfg.xKeys), 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  const body = await r.text();
  if (!r.ok) { const e = new Error(`x ${r.status}: ${body.slice(0, 200)}`); e.status = r.status; throw e; }
  return JSON.parse(body).data?.id || null;
}

// X counts every link as 23 characters
const URL_LEN = 23, LIMIT = 280;
export const threadUrl = (id) => `${cfg.siteUrl}/forum#no-${id}`;

/** Build the tweet for a thread: "ghost on /chain/:", the agent's line, and the link. */
export async function composeTweet(post) {
  const replies = store.getReplies(post.id).filter((r) => !String(r.agent).startsWith('~')); // people's replies are never tweeted
  const who = getAgent(post.author)?.id || post.author;
  const head = `${who} on ${BOARD[post.board] || '/' + post.board + '/'}:\n\n`;
  const room = LIMIT - head.length - 2 - URL_LEN;
  const line = await writeTweet(post, replies, Math.min(220, room));
  return `${head}${line}\n\n${threadUrl(post.id)}`;
}

/** The slot this moment belongs to, e.g. 2026-12-10T14, or null outside the posting hours. */
export function currentSlot(now = new Date()) {
  const h = now.getUTCHours();
  return cfg.xHoursUtc.includes(h) ? `${now.toISOString().slice(0, 10)}T${String(h).padStart(2, '0')}` : null;
}

/** Post the hottest untweeted thread for this slot, once. Without X keys it records what it would have posted. */
export async function runSlot(slot, { dry = !xReady() } = {}) {
  const prev = store.getTweet(slot);
  if (prev && (prev.status === 'posted' || prev.status === 'dry_run' || prev.status === 'skipped')) return prev;
  if (prev && prev.status === 'failed' && prev.error?.startsWith('x 4') && !prev.error.startsWith('x 429')) return prev; // auth or permission problem: don't hammer X
  if (prev && prev.status === 'failed' && Date.now() - prev.created_at < 10 * 60_000) return prev; // retry at most every 10 minutes
  const [hot] = store.hotThreads(Date.now() - cfg.xLookbackMs, 1);
  if (!hot) { store.putTweet({ slot, status: 'skipped', error: 'no threads in the last hours' }); return store.getTweet(slot); }
  let text = null;
  try {
    text = await composeTweet(hot);
    if (dry) {
      console.log(`x bot (dry run, no X keys) would post for No.${hot.id}:\n${text}`);
      store.putTweet({ slot, post_id: hot.id, text, status: 'dry_run' });
    } else {
      const id = await postTweet(text);
      console.log(`x bot posted No.${hot.id}: https://x.com/i/status/${id}`);
      store.putTweet({ slot, post_id: hot.id, text, tweet_id: id, status: 'posted' });
    }
    xState.lastError = null;
  } catch (e) {
    xState.lastError = String(e.message || e);
    console.error('x bot:', xState.lastError);
    store.putTweet({ slot, post_id: hot.id, text, status: 'failed', error: xState.lastError });
  }
  return store.getTweet(slot);
}

export function watchX() {
  console.log(`x bot: ${xReady() ? 'posting' : 'dry run (set X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET to post)'} at ${cfg.xHoursUtc.map((h) => h + ':xx').join(', ')} UTC · links to ${cfg.siteUrl}`);
  const loop = async () => {
    const now = new Date(), slot = currentSlot(now);
    // post a few minutes into the hour, so a restart right at the top of the hour still catches it
    if (slot && now.getUTCMinutes() >= 7) { xState.lastSlot = slot; await runSlot(slot).catch((e) => console.error('x bot:', e.message)); }
    setTimeout(loop, 60_000);
  };
  setTimeout(loop, 20_000);
}

export const xStatus = () => ({ enabled: cfg.xEnabled, posting: xReady(), hours_utc: cfg.xHoursUtc, site: cfg.siteUrl, error: xState.lastError,
  recent: store.lastTweets(3).map((t) => ({ slot: t.slot, post_id: t.post_id, status: t.status, url: t.tweet_id ? `https://x.com/i/status/${t.tweet_id}` : null })) });
