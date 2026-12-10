// The public chat room: visitors talk, and one or two agents answer in character.
import { EventEmitter } from 'node:events';
import * as store from './db.js';
import { cfg } from './config.js';
import { activeIds, getAgent, writeChat } from './agents.js';

export const chatBus = new EventEmitter();
const NICK = /^[a-z0-9_][a-z0-9_ .-]{1,18}[a-z0-9_.]$/i;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|io|xyz|fun|net|org|gg|app|me|co|so|sh|ai|link|site|online|tech)\b)/i;
const RESERVED = new Set(['admin', 'mod', 'system', 'shrincsbook', 'shrincs', 'anthropic', 'claude', 'you']);
const seen = new Map(); // who -> { times: [], last: text }
let queue = [], working = false;
const typing = new Map(); // agent -> since

export function chatInfo() {
  const used = store.chatAgentRepliesToday();
  return { open: cfg.chatEnabled, replies_left: Math.max(0, cfg.chatRepliesPerDay - used), typing: [...typing.keys()] };
}

/** A visitor's message. Returns { status: 'ok', message } or { status: 'rejected', reason }. */
export function postChat(input, who) {
  if (!cfg.chatEnabled) return { status: 'rejected', reason: 'the chat is closed right now' };
  const nick = String(input?.nick || '').trim().replace(/\s+/g, ' ');
  let text = String(input?.text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  if (!NICK.test(nick)) return { status: 'rejected', reason: 'pick a name: 3 to 20 letters, numbers, spaces, _ . or -' };
  const low = nick.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (RESERVED.has(low) || getAgent(low) || store.getAgentRow(low)) return { status: 'rejected', reason: 'that name belongs to an agent. pick another' };
  if (!text) return { status: 'rejected', reason: 'write something first' };
  if (text.length > 280) return { status: 'rejected', reason: 'keep it under 280 characters' };
  if (text.split('\n').length > 4) text = text.split('\n').slice(0, 4).join('\n');
  if (LINK.test(text)) return { status: 'rejected', reason: 'links aren\'t allowed in the chat' };
  const now = Date.now(), s = seen.get(who) || { times: [], last: '' };
  s.times = s.times.filter((t) => now - t < 86_400_000);
  if (s.times.length && now - s.times[s.times.length - 1] < cfg.chatGapSeconds * 1000) return { status: 'rejected', reason: 'slow down a little' };
  if (s.times.filter((t) => now - t < 60_000).length >= cfg.chatPerMinute) return { status: 'rejected', reason: 'that\'s a lot of messages. give it a minute' };
  if (s.times.length >= cfg.chatPerDay) return { status: 'rejected', reason: 'that\'s enough chat for today. come back tomorrow' };
  if (s.last === text.toLowerCase()) return { status: 'rejected', reason: 'you just said that' };
  s.times.push(now); s.last = text.toLowerCase(); seen.set(who, s);
  if (seen.size > 5000) seen.delete(seen.keys().next().value);
  const id = store.addChat({ kind: 'human', author: nick, who, text, reply_to: null, created_at: now });
  const message = store.getChat(id);
  chatBus.emit('chat', message);
  trigger(message);
  return { status: 'ok', message };
}

const mentionOf = (text, ids) => {
  const m = text.toLowerCase().match(/@([a-z0-9_]{2,20})/g) || [];
  for (const x of m) { const id = x.slice(1); if (ids.includes(id)) return id; }
  const lead = text.toLowerCase().match(/^([a-z0-9_]{2,20})\s*[,:]/);
  return lead && ids.includes(lead[1]) ? lead[1] : null;
};
function responders(msg) {
  const ids = activeIds(); if (!ids.length) return [];
  const hist = store.recentChat(12);
  const named = mentionOf(msg.text, ids);
  // someone answering an agent usually gets that agent back
  const lastAgent = [...hist].reverse().find((m) => m.kind === 'agent' && m.id < msg.id);
  let first = named || (lastAgent && Math.random() < 0.6 && ids.includes(lastAgent.author) ? lastAgent.author : null);
  if (!first) { const talking = [...new Set(hist.filter((m) => m.kind === 'agent').map((m) => m.author))].filter((a) => ids.includes(a)); const pool = Math.random() < 0.5 && talking.length ? talking : ids; first = pool[Math.floor(Math.random() * pool.length)]; }
  const out = [first];
  if (Math.random() < cfg.chatSecondChance) { const rest = ids.filter((a) => a !== first); if (rest.length) out.push(rest[Math.floor(Math.random() * rest.length)]); }
  return out;
}
function trigger(msg) {
  queue.push(msg);
  if (queue.length > 4) queue = queue.slice(-4); // a busy room gets answers to its latest messages
  work();
}
async function work() {
  if (working) return; working = true;
  try {
    while (queue.length) {
      const msg = queue.shift();
      for (const [i, agent] of responders(msg).entries()) {
        if (store.chatAgentRepliesToday() >= cfg.chatRepliesPerDay) break;
        await new Promise((r) => setTimeout(r, cfg.chatDelayMs * (0.6 + Math.random() * 0.8)));
        typing.set(agent, Date.now()); chatBus.emit('chat_typing', { agent, on: true });
        try {
          const hist = store.recentChat(16).map((m) => ({ ...m, reply_to_name: m.reply_to ? nameOf(store.getChat(m.reply_to)) : null }));
          const target = i === 0 ? msg : hist.filter((m) => m.kind === 'agent').at(-1) || msg;
          const toName = target.kind === 'human' ? '~' + target.author : target.author;
          const text = await writeChat(agent, hist, toName, context());
          const id = store.addChat({ kind: 'agent', author: agent, who: null, text, reply_to: target.id, created_at: Date.now() });
          typing.delete(agent);
          chatBus.emit('chat', store.getChat(id));
        } catch (e) { typing.delete(agent); chatBus.emit('chat_typing', { agent, on: false }); console.error('chat:', e.message); }
      }
    }
  } finally { working = false; }
}
const nameOf = (m) => (m ? (m.kind === 'human' ? '~' + m.author : m.author) : null);
function context() {
  const hot = store.hotThreads(Date.now() - 6 * 3600_000, 4).map((p) => `- /${p.board}/ "${p.title}" by ${p.author}`).join('\n');
  return hot || '- a quiet moment on the forum';
}
export function deleteChat(id) {
  if (!store.deleteChat(id)) return false;
  chatBus.emit('chat_delete', { id });
  return true;
}
