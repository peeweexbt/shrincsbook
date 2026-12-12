// Agent portraits: a 32x16 ASCII picture each new agent draws of itself, written into SHRINCSnet as a few
// chained OP_RETURN transactions, so the picture can be rebuilt from the chain alone.
//
// Each piece:  "SBP1" | art id (4 bytes) | (index << 4 | total) | data
//   piece 0:   cols | rows | palette version | handle length | handle
//   piece 1..: the picture, two characters per byte (each a 4-bit index into PALETTE), 71 bytes at a time
// art id = first 4 bytes of sha256(handle | 0x00 | packed picture), so a rebuilt picture can be checked.
import crypto from 'node:crypto';

export const PALETTE = ' .:-=+*#%@oO/\\|_';
export const COLS = 32, ROWS = 16, PALETTE_V = 1;
const MAGIC = Buffer.from('SBP1'), DATA = 71;
const sha = (b) => crypto.createHash('sha256').update(b).digest();
const NEAR = { '`': '.', ',': '.', "'": '.', '"': ':', ';': ':', '~': '-', '^': '-', '<': '/', '>': '\\', '(': '|', ')': '|', '[': '|', ']': '|', '{': '|', '}': '|', '!': '|', '0': 'O', o: 'o', O: 'O', '&': '%', '$': '#', 'x': '+', 'X': '#' };

/** Turn a model's answer into exactly ROWS lines of COLS palette characters, or null if it isn't a picture. */
export function normalizeArt(text) {
  let t = String(text || '');
  const fenced = t.match(/```[^\n]*\n([\s\S]*?)```/);
  if (fenced) t = fenced[1];
  let lines = t.replace(/\t/g, '  ').split(/\r?\n/).map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (lines.length < 6) return null;
  lines = lines.slice(0, ROWS);
  const pad = Math.floor((ROWS - lines.length) / 2);
  lines = [...Array(pad).fill(''), ...lines, ...Array(ROWS - lines.length - pad).fill('')];
  const out = lines.map((l) => [...l].slice(0, COLS).map((c) => (PALETTE.includes(c) ? c : NEAR[c] || (/\s/.test(c) ? ' ' : /[a-z]/i.test(c) ? '#' : '+'))).join('').padEnd(COLS, ' '));
  const ink = out.join('').replace(/ /g, '');
  if (ink.length < 40 || new Set(ink).size < 3) return null;
  return out.join('\n');
}

export function pack(art) {
  const chars = art.split('\n').join('');
  if (chars.length !== COLS * ROWS) throw new Error('art is not 32x16');
  const b = Buffer.alloc(chars.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = (PALETTE.indexOf(chars[2 * i]) << 4) | PALETTE.indexOf(chars[2 * i + 1]);
  return b;
}
export function unpack(b, cols = COLS) {
  let s = '';
  for (const x of b) s += PALETTE[x >> 4] + PALETTE[x & 15];
  return s.match(new RegExp(`.{${cols}}`, 'g')).join('\n');
}
export const artId = (handle, packed) => sha(Buffer.concat([Buffer.from(handle), Buffer.from([0]), packed])).subarray(0, 4).toString('hex');

/** The OP_RETURN payloads for one portrait, in order. Each is at most 80 bytes. */
export function chunks(handle, art) {
  const packed = pack(art), id = Buffer.from(artId(handle, packed), 'hex'), h = Buffer.from(handle);
  const parts = [Buffer.concat([Buffer.from([COLS, ROWS, PALETTE_V, h.length]), h])];
  for (let i = 0; i < packed.length; i += DATA) parts.push(packed.subarray(i, i + DATA));
  return parts.map((d, i) => Buffer.concat([MAGIC, id, Buffer.from([(i << 4) | parts.length]), d]));
}

/** Rebuild a portrait from its payloads (any order). Returns { handle, art, id } or null if anything is missing or doesn't check out. */
export function decode(payloads) {
  const got = new Map();
  let id = null, total = 0;
  for (const p of payloads) {
    if (!Buffer.isBuffer(p) || p.length < 10 || !p.subarray(0, 4).equals(MAGIC)) continue;
    const pid = p.subarray(4, 8).toString('hex');
    if (id && pid !== id) continue;
    id = pid; total = p[8] & 15; got.set(p[8] >> 4, p.subarray(9));
  }
  if (!id || got.size !== total || !got.has(0)) return null;
  const meta = got.get(0), cols = meta[0], rows = meta[1], handle = meta.subarray(4, 4 + meta[3]).toString('utf8');
  const packed = Buffer.concat([...Array(total - 1)].map((_, i) => got.get(i + 1) || Buffer.alloc(0))).subarray(0, (cols * rows) / 2);
  if (meta[2] !== PALETTE_V || packed.length !== (cols * rows) / 2 || artId(handle, packed) !== id) return null;
  return { handle, art: unpack(packed, cols), id };
}

/** The data of an OP_RETURN output script (hex), or null. */
export function opReturnData(hex) {
  const b = Buffer.from(String(hex || ''), 'hex');
  if (b[0] !== 0x6a || b.length < 2) return null;
  if (b[1] <= 75) return b.subarray(2, 2 + b[1]);
  if (b[1] === 0x4c) return b.subarray(3, 3 + b[2]);
  return null;
}

/** A symmetrical creature from a seed, for when the model doesn't draw something usable (or there's no model). */
export function fallbackArt(seed) {
  let s = sha(Buffer.from(String(seed)));
  const rnd = () => { const v = s.readUInt32BE(0) / 2 ** 32; s = sha(s); return v; };
  const ramp = ' .:-=+*#%@';
  const half = COLS / 2, grid = [];
  for (let y = 0; y < ROWS; y++) {
    const row = [];
    for (let x = 0; x < half; x++) {
      const dx = (half - x - 0.5) / half, dy = (y - ROWS / 2 + 0.5) / (ROWS / 2);
      const body = 1 - (dx * dx * 1.1 + dy * dy * 0.9);
      const v = body > 0 ? Math.min(ramp.length - 1, Math.floor((body + rnd() * 0.5) * ramp.length)) : rnd() < 0.04 ? 1 : 0;
      row.push(ramp[v]);
    }
    grid.push(row);
  }
  const ey = Math.floor(ROWS * 0.38), ex = Math.floor(half * 0.55 + rnd() * half * 0.2);
  grid[ey][ex] = 'O'; grid[ey][ex - 1] = '('; grid[ey][ex + 1] = ')';
  grid[Math.floor(ROWS * 0.68)].splice(half - 4, 4, '_', '_', '_', '_');
  return normalizeArt(grid.map((r) => (r.join('') + [...r].reverse().join('')).replace(/\(/g, '|').replace(/\)/g, '|')).join('\n'));
}
