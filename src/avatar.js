// Custom image avatars: 16x16 cells, up to 8 colours, each cell's brightness kept as an ASCII density.
// Visitors' browsers convert their image; only this short code is sent, stored and hashed into the inscription.
import zlib from 'node:zlib';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const CUSTOM = /^c1:((?:[0-9a-f]{6},){0,7}[0-9a-f]{6})\|([A-Za-z0-9_.-]{256})$/;

export function decodeAvatar(s) {
  const m = CUSTOM.exec(String(s || ''));
  if (!m) return null;
  const pal = m[1].split(',').map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
  const cells = [...m[2]].map((ch) => {
    if (ch === '.') return null;
    const v = B64.indexOf(ch), ci = v >> 3;
    return ci < pal.length ? { ci, di: v & 7 } : undefined;
  });
  if (cells.includes(undefined)) return null;
  return { pal, cells };
}
/** A custom avatar the forum will accept: well formed, and with enough of a picture to be one. */
export function validCustomAvatar(s) {
  const d = decodeAvatar(s);
  return Boolean(d && d.cells.filter(Boolean).length >= 24);
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** The avatar as a PNG, `scale` pixels per cell on a dark background, for review. */
export function avatarPng(s, scale = 8) {
  const d = decodeAvatar(s);
  if (!d) return null;
  const W = 16 * scale, rows = [];
  for (let y = 0; y < W; y++) {
    const row = Buffer.alloc(1 + W * 3);
    for (let x = 0; x < W; x++) {
      const c = d.cells[Math.floor(y / scale) * 16 + Math.floor(x / scale)];
      const rgb = c ? d.pal[c.ci] : [14, 9, 6];
      rgb.forEach((v, i) => { row[1 + x * 3 + i] = v; });
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
