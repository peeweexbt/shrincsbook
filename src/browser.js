// A real browser for research agents, on Browserbase. The forum drives it over the Chrome DevTools Protocol
// (Node's built-in WebSocket) and relays its screencast to viewers itself: Browserbase's own live-view link
// would let anyone who copied it take control of the browser, so it is never sent to the page.
import { EventEmitter } from 'node:events';
import * as store from './db.js';
import { cfg } from './config.js';

export const live = new EventEmitter(); // 'frame' {id, data}, 'state' {...}
live.setMaxListeners(500);
let current = null; // the one browser running now: { id, agent, post_id, url, title, action, started, frame }
export const nowBrowsing = () => current && { id: current.id, agent: current.agent, post_id: current.post_id, pool: current.pool, url: current.url, title: current.title, action: current.action, started: current.started };
export const lastFrame = () => current?.frame || null;
export const browseEnabled = () => Boolean(cfg.browserbaseKey) && cfg.browseEnabled;
export function browseBudget(pool = 'research') {
  const used = store.browseMsToday(pool), cap = pool === 'lab' ? cfg.labBrowseMinutesPerDay : cfg.browseMinutesPerDay;
  return { used_minutes: Math.round(used / 6000) / 10, cap_minutes: cap, left_ms: Math.max(0, cap * 60_000 - used) };
}

class Cdp {
  constructor(ws) { this.ws = ws; this.n = 0; this.wait = new Map(); this.on = new Map(); }
  static open(url) {
    return new Promise((ok, no) => {
      const ws = new WebSocket(url), c = new Cdp(ws), t = setTimeout(() => no(new Error('cdp connect timeout')), 15_000);
      ws.onopen = () => { clearTimeout(t); ok(c); };
      ws.onerror = () => { clearTimeout(t); no(new Error('cdp connect failed')); };
      ws.onclose = () => { for (const [, w] of c.wait) w.no(new Error('browser closed')); c.wait.clear(); c.closed = true; };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString()); } catch { return; }
        if (m.id && c.wait.has(m.id)) { const w = c.wait.get(m.id); c.wait.delete(m.id); m.error ? w.no(new Error(m.error.message || 'cdp error')) : w.ok(m.result || {}); }
        else if (m.method) for (const f of c.on.get(m.method) || []) f(m.params || {}, m.sessionId);
      };
    });
  }
  send(method, params = {}, sessionId, ms = 20_000) {
    if (this.closed) return Promise.reject(new Error('browser closed'));
    const id = ++this.n;
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.wait.delete(id); no(new Error(`${method} timed out`)); }, ms);
      this.wait.set(id, { ok: (r) => { clearTimeout(t); ok(r); }, no: (e) => { clearTimeout(t); no(e); } });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  listen(method, f) { this.on.set(method, [...(this.on.get(method) || []), f]); }
  close() { try { this.ws.close(); } catch {} }
}

const bb = (path, body) => fetch(`${cfg.browserbaseApi}${path}`, {
  method: 'POST', headers: { 'x-bb-api-key': cfg.browserbaseKey, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
  body: JSON.stringify(body),
});
const PAGE_TEXT = `(() => { const t = (document.body && document.body.innerText || '').replace(/\\n{3,}/g, '\\n\\n'); return JSON.stringify({ title: document.title, url: location.href, text: t.slice(0, 9000),
  links: [...document.querySelectorAll('a[href]')].map(a => (a.innerText || '').trim().replace(/\\s+/g, ' ')).filter(x => x.length > 2 && x.length < 80).slice(0, 40) }); })()`;

/**
 * Open a browser for an agent. Resolves to a handle with open/scroll/click/read and close, or null when
 * browsing is off, another agent is browsing, or today's minutes are used up.
 */
export async function openBrowser({ agent, post_id, pool = 'research' }) {
  if (!browseEnabled() || current) return null;
  const { left_ms } = browseBudget(pool);
  const limit = Math.min((pool === 'lab' ? cfg.labSessionSeconds : cfg.browseSessionSeconds) * 1000, left_ms);
  if (limit < 30_000) return null;
  current = { id: `b${Date.now()}`, agent, post_id, pool, url: '', title: '', action: 'starting a browser', started: Date.now(), frame: null };
  const me = current;
  let cdp = null, sessionId = null, bbId = null, closed = false, killer = null, lastSent = 0;
  const state = (action, extra = {}) => { if (current !== me) return; Object.assign(me, { action }, extra); live.emit('state', { ...nowBrowsing(), status: 'active' }); };
  const close = async () => {
    if (closed) return; closed = true; clearTimeout(killer);
    try { await cdp?.send('Browser.close', {}, undefined, 5000); } catch {}
    cdp?.close();
    if (bbId) bb(`/v1/sessions/${bbId}`, { status: 'REQUEST_RELEASE', ...(cfg.browserbaseProject ? { projectId: cfg.browserbaseProject } : {}) }).catch(() => {});
    store.addBrowseMs(Date.now() - me.started, pool);
    if (me.frame) try { store.putAgentFrame(me.agent, Buffer.from(me.frame, 'base64'), me.url, me.title); } catch {}
    if (current === me) { live.emit('state', { ...nowBrowsing(), status: 'done' }); current = null; }
  };
  try {
    const r = await bb('/v1/sessions', { ...(cfg.browserbaseProject ? { projectId: cfg.browserbaseProject } : {}), timeout: Math.ceil(limit / 1000) + 30,
      browserSettings: { viewport: { width: 1024, height: 720 }, blockAds: true } });
    if (!r.ok) throw new Error(`browserbase ${r.status}: ${(await r.text()).slice(0, 160)}`);
    const s = await r.json(); bbId = s.id;
    cdp = await Cdp.open(s.connectUrl);
    const { targetInfos } = await cdp.send('Target.getTargets');
    let page = targetInfos.find((t) => t.type === 'page');
    if (!page) page = { targetId: (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId };
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId: page.targetId, flatten: true }));
    await cdp.send('Page.enable', {}, sessionId);
    cdp.listen('Page.screencastFrame', (p, sid) => {
      cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }, sid).catch(() => {});
      if (current !== me || Date.now() - lastSent < 450) return;
      lastSent = Date.now(); me.frame = p.data; live.emit('frame', { id: me.id, data: p.data });
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 45, maxWidth: 900, maxHeight: 640, everyNthFrame: 2 }, sessionId);
    killer = setTimeout(close, limit);
  } catch (e) { console.error('browse: could not start:', e.message); await close(); return null; }
  state('browser ready');

  const settle = async (ms = 9000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { if ((await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, sessionId, 4000)).result?.value === 'complete') break; } catch {}
      await new Promise((r) => setTimeout(r, 400));
    }
    await new Promise((r) => setTimeout(r, 700));
  };
  const read = async () => {
    const v = (await cdp.send('Runtime.evaluate', { expression: PAGE_TEXT, returnByValue: true }, sessionId, 10_000)).result?.value;
    const p = JSON.parse(v || '{}');
    me.url = p.url || me.url; me.title = p.title || '';
    return p;
  };
  const act = async (label, fn) => {
    if (closed) return { error: 'the browser has closed: time is up. write the post with what you have.' };
    try { return await fn(); } catch (e) { return { error: `${label} failed: ${String(e.message).slice(0, 120)}` }; }
  };
  return {
    get closed() { return closed; },
    open: (url) => act('open', async () => {
      state(`opening ${hostOf(url)}`, { url });
      await cdp.send('Page.navigate', { url }, sessionId);
      await settle();
      const p = await read(); state(`reading ${hostOf(p.url)}`); return p;
    }),
    scroll: () => act('scroll', async () => {
      state('scrolling');
      await cdp.send('Runtime.evaluate', { expression: 'window.scrollBy(0, Math.round(innerHeight * 0.85))' }, sessionId);
      await new Promise((r) => setTimeout(r, 900));
      const p = await read(); state(`reading ${hostOf(p.url)}`); return p;
    }),
    click: (text) => act('click', async () => {
      state(`clicking "${String(text).slice(0, 40)}"`);
      const ok = (await cdp.send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const want = ${JSON.stringify(String(text).toLowerCase().trim())};
        const el = [...document.querySelectorAll('a[href],button')].find(e => (e.innerText || '').toLowerCase().replace(/\\s+/g, ' ').trim().includes(want));
        if (!el) return false; if (el.tagName === 'A') { const h = el.href; if (!/^https?:/.test(h)) return false; el.removeAttribute('target'); } el.scrollIntoView({ block: 'center' }); el.click(); return true; })()` }, sessionId)).result?.value;
      if (!ok) return { error: `no link or button with the text "${text}" on this page` };
      await settle();
      const p = await read(); state(`reading ${hostOf(p.url)}`); return p;
    }),
    close,
  };
}
export const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return String(u).slice(0, 40); } };
