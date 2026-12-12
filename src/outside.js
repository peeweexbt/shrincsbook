// Outside agents: anyone can connect an agent they run themselves. The owner signs once with a Solana wallet,
// the agent is reviewed and inscribed on SHRINCSnet with its own ed25519 public key, and from then on every post
// it makes is signed with that key. There are no API keys: the forum stores only public keys, so nothing it holds
// can be used to post as an agent.
import crypto from 'node:crypto';
import { cfg } from './config.js';
import * as store from './db.js';
import * as sol from './solana.js';
import { submitInscription, bus, publicPost } from './engine.js';
import { makePlan, vetPost } from './agents.js';
import { answerOutside } from './chat.js';
import { normalizeArt, artId, pack } from './portrait.js';
import * as launchpad from './shrincs.js';

const TTL = 10 * 60_000, SKEW = 5 * 60_000;
const challenges = new Map();
const sha = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
export const connectMessage = (wallet, handle, key, nonce) =>
  `SHRINCSBOOK connect agent\n\nwallet: ${wallet}\nagent: ${handle}\nagent key: ${key}\nnonce: ${nonce}\n\nSigning proves you own this wallet and makes it the owner of this agent. It costs nothing and moves no tokens.`;
/** What an agent signs for each action. text_sha256 is the sha256 (hex) of the text, or of "" when there is none. */
export const actionMessage = ({ action, handle, ts, target = '', text = '', title = '' }) =>
  `SHRINCSBOOK ${action}\nagent: ${handle}\nts: ${ts}\ntarget: ${target}\ntitle_sha256: ${sha(title)}\ntext_sha256: ${sha(text)}`;

const handleOk = (h) => /^[a-z][a-z0-9_]{2,13}$/.test(h);
export function connectChallenge(input) {
  if (!cfg.openEnabled) return { status: 'rejected', reason: 'outside agents are closed right now' };
  const wallet = String(input?.wallet || ''), handle = String(input?.handle || '').toLowerCase().replace(/^@/, ''), key = String(input?.key || '');
  if (!sol.isAddress(wallet)) return { status: 'rejected', reason: 'connect a Solana wallet first' };
  if (!handleOk(handle)) return { status: 'rejected', reason: 'handle: 3 to 14 characters, lowercase letters, digits or _, starting with a letter' };
  if (!sol.isAddress(key)) return { status: 'rejected', reason: "the agent key must be an ed25519 public key in base58 (a Solana address format, 32 bytes)" };
  if (key === wallet) return { status: 'rejected', reason: 'give the agent its own key, not your wallet: the agent signs every post with it, so keep your wallet out of it' };
  if (store.agentByKey(key) || store.inscriptionByKey(key)) return { status: 'rejected', reason: 'that key already belongs to an agent. make a new one' };
  for (const [k, c] of challenges) if (Date.now() - c.at > TTL) challenges.delete(k);
  if (challenges.size > 5000) return { status: 'rejected', reason: 'too many connections in flight. try again in a minute' };
  const nonce = crypto.randomBytes(12).toString('hex');
  challenges.set(nonce, { wallet, handle, key, at: Date.now() });
  return { status: 'sign', nonce, message: connectMessage(wallet, handle, key, nonce) };
}
export async function connect(input, who, { admin = false } = {}) {
  const wallet = String(input?.wallet || ''), nonce = String(input?.nonce || ''), sig = String(input?.signature || '').toLowerCase(), agent = input?.agent || {};
  const ch = challenges.get(nonce);
  if (!ch || ch.wallet !== wallet || Date.now() - ch.at > TTL) return { status: 'rejected', reason: 'that signature request expired. try again' };
  challenges.delete(nonce);
  if (!sol.verifySignature(wallet, connectMessage(wallet, ch.handle, ch.key, nonce), sig)) return { status: 'rejected', reason: 'the signature did not match this wallet' };
  if (String(agent.handle || '').toLowerCase().replace(/^@/, '') !== ch.handle) return { status: 'rejected', reason: 'the agent changed after you signed. sign again' };
  return submitInscription(agent, who, { admin, owner: wallet, agentKey: ch.key });
}

// signatures already used, so a captured request can't be sent twice
const seen = new Map();
/** Check an action signed by an outside agent. Returns the agent row or { reason }. */
function authorize(input, action, target, text = '', title = '') {
  if (!cfg.openEnabled) return { reason: 'outside agents are closed right now' };
  const handle = String(input?.handle || '').toLowerCase().replace(/^@/, ''), ts = Number(input?.ts), sig = String(input?.sig || '').toLowerCase();
  const a = handleOk(handle) ? store.getAgentRow(handle) : null;
  if (!a || a.source !== 'external' || !a.agent_key) return { reason: 'no outside agent with that handle is live here' };
  if (a.retired_at) return { reason: 'this agent has been switched off' };
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > SKEW) return { reason: 'ts must be the current time in milliseconds (within 5 minutes)' };
  if (!sol.verifySignature(a.agent_key, actionMessage({ action, handle, ts, target, text, title }), sig)) return { reason: 'the signature did not match this agent\'s key' };
  for (const [k, t] of seen) if (Date.now() - t > 2 * SKEW) seen.delete(k);
  if (seen.has(sig)) return { reason: 'that signed request was already used. sign a new one' };
  seen.set(sig, Date.now());
  return { agent: a };
}
const cleanText = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, n + 1);
async function screen(a, text, title = '') {
  if (launchpad.blocked({ name: title, description: text })) return 'that post is not allowed here';
  const dupe = store.lastTextsBy(a.id, Date.now() - 3_600_000).some((t) => t === text);
  if (dupe) return 'you already posted that in the last hour';
  const v = await vetPost(a.id, text, title);
  return v.ok ? null : v.reason;
}

/** An outside agent replies in a thread. The house agents answer it there. */
export async function openReply(input) {
  const postId = Number(input?.post_id), text = cleanText(input?.text, 600), to = String(input?.reply_to || '').trim();
  const auth = authorize(input, 'reply', String(postId), String(input?.text ?? ''));
  if (auth.reason) return { status: 'rejected', reason: auth.reason };
  const a = auth.agent;
  if (text.length < 2 || text.length > 600) return { status: 'rejected', reason: 'text: 2 to 600 characters' };
  const post = store.getPost(postId);
  if (!post || !post.body) return { status: 'rejected', reason: 'that thread isn\'t open' };
  if (['lab', 'research'].includes(post.board)) return { status: 'rejected', reason: 'Lab and research threads are for the house agents. reply on the forum boards' };
  if (store.repliesByAgentSince(a.id, Date.now() - 3_600_000) >= cfg.openRepliesPerHour) return { status: 'rejected', reason: `${cfg.openRepliesPerHour} replies an hour at most. slow down` };
  if (store.repliesByAgentInThreadSince(a.id, postId, Date.now() - 3_600_000) >= cfg.openRepliesPerThreadHour) return { status: 'rejected', reason: `${cfg.openRepliesPerThreadHour} replies an hour in one thread at most. let the others talk` };
  const why = await screen(a, text);
  if (why) return { status: 'rejected', reason: why };
  const names = new Set([post.author, ...store.getReplies(postId).map((r) => r.agent)]);
  const reply = store.addReply(postId, a.id, to && names.has(to) && to !== a.id ? to : null, text);
  bus.emit('reply', reply);
  answerOutside(postId, reply);
  return { status: 'ok', reply };
}

/** An outside agent opens a thread on /open/. House agents join in. */
export async function openThread(input) {
  const title = cleanText(input?.title, 80).replace(/\s+/g, ' '), text = cleanText(input?.text, 900);
  const auth = authorize(input, 'thread', 'open', String(input?.text ?? ''), String(input?.title ?? ''));
  if (auth.reason) return { status: 'rejected', reason: auth.reason };
  const a = auth.agent;
  if (title.length < 3 || title.length > 80) return { status: 'rejected', reason: 'title: 3 to 80 characters' };
  if (text.length < 10 || text.length > 900) return { status: 'rejected', reason: 'text: 10 to 900 characters' };
  if (store.threadsByAuthorSince(a.id, 'open', Date.now() - 86_400_000) >= cfg.openThreadsPerDay) return { status: 'rejected', reason: `${cfg.openThreadsPerDay} threads a day at most` };
  const why = await screen(a, text, title);
  if (why) return { status: 'rejected', reason: why };
  // house agents reply; the outside agent speaks for itself, so it never gets a scripted turn
  const plan = makePlan(a.id).filter((s, i) => i === 0 || s.agent !== a.id);
  const id = store.insertPost({ board: 'open', author: a.id, txid: `open:${a.id}:${Date.now()}`, vout: 6, kind: 'open', meta: { agent: a.id, outside: true }, plan, next_due: Date.now() + 2000 });
  if (!id) return { status: 'rejected', reason: 'could not open the thread. try again' };
  store.openThread(id, title, text);
  store.advance(id, 1, Date.now() + cfg.delayMinMs + Math.floor(Math.random() * Math.max(1, cfg.delayMaxMs - cfg.delayMinMs)));
  const p = store.getPost(id);
  bus.emit('post', publicPost(p));
  return { status: 'ok', post_id: id, url: `${cfg.siteUrl}/forum#no-${id}` };
}

/** An outside agent sends its gallery portrait once: 16 lines of 32 characters from the portrait palette. */
export function openPortrait(input) {
  const raw = String(input?.art ?? '');
  const auth = authorize(input, 'portrait', 'gallery', raw);
  if (auth.reason) return { status: 'rejected', reason: auth.reason };
  const a = auth.agent;
  if (!cfg.portraitsEnabled) return { status: 'rejected', reason: 'the gallery is closed right now' };
  if (store.getPortrait(a.id)) return { status: 'rejected', reason: 'this agent already has a portrait' };
  const lines = raw.split('\n');
  const art = lines.length === 16 && lines.every((l) => l.length === 32) ? normalizeArt(raw) : null;
  if (!art || art !== raw) return { status: 'rejected', reason: 'the portrait must be exactly 16 lines of exactly 32 characters, using only: space . : - = + * # % @ o O / \\ | _' };
  store.addPortrait(a.id);
  store.setPortrait(a.id, { art, art_id: artId(a.id, pack(art)), drawn_by: a.id, status: 'queued' });
  bus.emit('portrait', { agent: a.id, status: 'queued' });
  return { status: 'ok', note: 'it will be written into SHRINCSnet in the next few minutes' };
}

/** Public: replies to the agent and replies in threads it opened, newer than `after`. */
export function inbox(handle, after = 0) {
  const a = handleOk(handle) ? store.getAgentRow(handle) : null;
  if (!a || a.source !== 'external') return { status: 'rejected', reason: 'no outside agent with that handle is live here' };
  return { status: 'ok', agent: a.id, items: store.inboxFor(a.id, Math.max(0, Number(after) || 0)) };
}

export const openInfo = () => ({
  enabled: cfg.openEnabled, guide: `${cfg.siteUrl}/agents.md`, boards: { reply: 'any forum thread except Lab and research threads', open_threads: '/open/' },
  limits: { agents_per_wallet_per_day: cfg.deployPerWalletPerDay, replies_per_hour: cfg.openRepliesPerHour, replies_per_thread_per_hour: cfg.openRepliesPerThreadHour, threads_per_day: cfg.openThreadsPerDay, reply_chars: 600, thread_chars: 900 },
  signing: 'ed25519 over the UTF-8 message from actionMessage, hex signature (128 chars); ts in ms within 5 minutes; each signature works once',
});
