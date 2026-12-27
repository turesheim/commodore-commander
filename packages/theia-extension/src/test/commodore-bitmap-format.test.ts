import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bitmapCell, bitmapColor, bitmapSlot, blankBitmap, exportKoala, importKoala,
  paintBitmap, parseBitmap, serializeBitmap, setBitmapColor
} from '../common/commodore-bitmap-format';

test('Koala round trip retains load address and unused bits', () => {
  const source = Uint8Array.from({ length: 10003 }, (_, i) => (i * 29) & 255);
  assert.deepEqual(exportKoala(parseBitmap(serializeBitmap(importKoala(source)))), source);
  assert.throws(() => importKoala(source.slice(1)));
  assert.throws(() => parseBitmap('{}'));
});

test('multicolor pixel pairs use VIC-II cell layout and independent palette nibbles', () => {
  const { data } = blankBitmap();
  for (let i = 0; i < 4; i++) paintBitmap(data, i, 0, i);
  assert.equal(data[0], 0x1b);
  paintBitmap(data, 159, 199, 3);
  assert.equal(data[7999], 3);
  assert.equal(bitmapSlot(data, 159, 199), 3);
  assert.equal(bitmapCell(4, 8), 41);
  data[9041] = 0xa0;
  [5, 4, 3, 2].forEach((c, i) => setBitmapColor(data, 41, i, c));
  assert.equal(data[8041], 0x43);
  assert.equal(data[9041], 0xa2);
  assert.equal(bitmapColor(data, 99, 0), 5);
  assert.deepEqual([1, 2, 3].map(slot => bitmapColor(data, 41, slot)), [4, 3, 2]);
});
