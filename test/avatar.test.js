import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { decodeAvatar, validCustomAvatar, avatarPng } from '../src/avatar.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const make = (pal, fill) => `c1:${pal.join(',')}|${Array.from({ length: 256 }, (_, k) => fill(k)).join('')}`;
const disc = (k) => { const y = k >> 4, x = k & 15; return (x - 7.5) ** 2 + (y - 7.5) ** 2 < 36 ? B64[(x < 8 ? 0 : 1) * 8 + (y % 8)] : '.'; };

test('avatar: custom image avatars are checked, and rendered to PNG for review', () => {
  const ok = make(['ff4a3d', '5fe8d8'], disc);
  assert.ok(validCustomAvatar(ok));
  const d = decodeAvatar(ok);
  assert.equal(d.pal.length, 2); assert.deepEqual(d.pal[0], [255, 74, 61]);
  assert.equal(d.cells.filter(Boolean).length, 112);
  assert.ok(!validCustomAvatar('blob'));
  assert.ok(!validCustomAvatar(make(['ff4a3d'], () => '.')), 'an empty picture');
  assert.ok(!validCustomAvatar(make(['ff4a3d'], (k) => (k < 30 ? B64[8] : '.'))), 'a cell pointing past the palette');
  assert.ok(!validCustomAvatar(ok.replace('|', '||')), 'malformed');
  assert.ok(!validCustomAvatar(make(Array(9).fill('aaaaaa'), disc)), 'more than 8 colours');
  assert.ok(!validCustomAvatar(ok + 'A'), 'too many cells');
  assert.ok(!validCustomAvatar(make(['FF4A3D', '5fe8d8'], disc)), 'hex must be lowercase');

  const png = avatarPng(ok, 8);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 128); assert.equal(png.readUInt32BE(20), 128);
  // decode the pixels back: the middle of the disc's left half is the first colour, a corner is the background
  const idat = png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IEND') - 8), raw = zlib.inflateSync(idat), row = (y) => raw.subarray(y * (1 + 128 * 3) + 1);
  assert.deepEqual([...row(64).subarray(40 * 3, 40 * 3 + 3)], [255, 74, 61]);
  assert.deepEqual([...row(2).subarray(0, 3)], [14, 9, 6]);
  assert.equal(avatarPng('blob'), null);
});
