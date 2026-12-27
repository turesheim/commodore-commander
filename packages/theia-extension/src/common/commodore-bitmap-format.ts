// C64 multicolor bitmap, screen RAM, color RAM, and background register.
export const BITMAP_BYTES = 10001;
export interface BitmapImage {
  loadAddress: number;
  data: Uint8Array;
}

export function blankBitmap(): BitmapImage {
  const data = new Uint8Array(BITMAP_BYTES);
  data.fill(0x1e, 8000, 9000);
  data.fill(2, 9000, 10000);
  return { loadAddress: 0x6000, data };
}

export function importKoala(bytes: Uint8Array): BitmapImage {
  if (bytes.length !== BITMAP_BYTES + 2) throw new Error('Expected a 10003-byte Koala picture.');
  return { loadAddress: bytes[0] | (bytes[1] << 8), data: Uint8Array.from(bytes.subarray(2)) };
}

export function exportKoala(image: BitmapImage): Uint8Array {
  const bytes = new Uint8Array(BITMAP_BYTES + 2);
  bytes[0] = image.loadAddress;
  bytes[1] = image.loadAddress >> 8;
  bytes.set(image.data, 2);
  return bytes;
}

export function serializeBitmap(image: BitmapImage): string {
  return JSON.stringify({
    format: 'commodore-commander.bitmap', version: 1, loadAddress: image.loadAddress,
    data: Array.from(image.data, value => value.toString(16).padStart(2, '0')).join('')
  }, null, 2) + '\n';
}

export function parseBitmap(text: string): BitmapImage {
  const obj = JSON.parse(text);
  if (obj?.format !== 'commodore-commander.bitmap' || obj.version !== 1 ||
      !Number.isInteger(obj.loadAddress) || obj.loadAddress < 0 || obj.loadAddress > 65535 ||
      typeof obj.data !== 'string' || obj.data.length !== BITMAP_BYTES * 2 || /[^a-f0-9]/i.test(obj.data)) {
    throw new Error('Expected a version 1 multicolor bitmap with 10001 bytes.');
  }
  const data = new Uint8Array(BITMAP_BYTES);
  for (let i = 0; i < data.length; i++) data[i] = parseInt(obj.data.slice(i * 2, i * 2 + 2), 16);
  return { loadAddress: obj.loadAddress, data };
}

export function bitmapCell(x: number, y: number): number {
  return (y >> 3) * 40 + (x >> 2);
}

export function bitmapSlot(data: Uint8Array, x: number, y: number): number {
  return (data[bitmapCell(x, y) * 8 + (y & 7)] >> (6 - 2 * (x & 3))) & 3;
}

export function paintBitmap(data: Uint8Array, x: number, y: number, slot: number): void {
  const offset = bitmapCell(x, y) * 8 + (y & 7);
  const shift = 6 - 2 * (x & 3);
  data[offset] = (data[offset] & ~(3 << shift)) | (slot << shift);
}

export function bitmapColor(data: Uint8Array, cell: number, slot: number): number {
  if (slot === 0) return data[10000] & 15;
  if (slot === 1) return data[8000 + cell] >> 4;
  return data[(slot === 2 ? 8000 : 9000) + cell] & 15;
}

export function setBitmapColor(data: Uint8Array, cell: number, slot: number, color: number): void {
  const offset = slot === 0 ? 10000 : (slot === 3 ? 9000 : 8000) + cell;
  data[offset] = slot === 1 ? (data[offset] & 15) | (color << 4) : (data[offset] & 240) | color;
}
