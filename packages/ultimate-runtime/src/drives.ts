import { devicePath } from './storage';

export interface UltimateDrive {
  id: 'a' | 'b';
  enabled: boolean;
  bus?: number;
  type?: string;
  image: string;
  folder: string;
}

export function parseDrives(drives: unknown): UltimateDrive[] {
  if (!Array.isArray(drives)) throw new Error('Invalid Ultimate drive response.');
  const result: UltimateDrive[] = [];
  for (const item of drives) {
    for (const id of ['a', 'b'] as const) {
      const drive = item?.[id];
      if (!drive || typeof drive.enabled !== 'boolean') continue;
      if (typeof drive.image_file !== 'string' || typeof drive.image_path !== 'string') {
        throw new Error('Cannot determine mounted media. Refresh the drive list.');
      }
      result.push({ id, enabled: drive.enabled, bus: drive.bus_id, type: drive.type,
        image: drive.image_file, folder: drive.image_path });
    }
  }
  return result;
}

function diskBlocks(size: number): number | undefined {
  return [683, 768, 802].find(n => size === n * 256 || size === n * 257);
}

export function checkD64(name: string, size: number): void {
  if (!/\.d64$/i.test(name) || !diskBlocks(size)) {
    throw new Error('Select a complete 35-, 40- or 42-track D64 image, with or without error bytes.');
  }
}

export function mountPath(id: UltimateDrive['id'], image?: string): string {
  let path = `drives/${id}:mount?type=d64&mode=readonly`;
  if (image !== undefined) {
    if (!/\.d64$/i.test(image)) throw new Error('Only D64 images can be mounted.');
    path += '&image=' + encodeURIComponent(devicePath(image));
  }
  return path;
}

// The Ultimate runner accepts PRG bytes. Read the boot program from the same
// image we mount, so a stale or unrelated sibling PRG can never be launched.
export function diskBootProgram(image: Uint8Array): Uint8Array {
  const blocks = diskBlocks(image.length);
  if (!blocks) throw new Error('Expected a complete D64 image.');
  const seen = new Set<number>();
  function sector(track: number, index: number): Uint8Array {
    const count = (t: number) => t <= 17 ? 21 : t <= 24 ? 19 : t <= 30 ? 18 : 17;
    let block = index;
    for (let t = 1; t < track; t++) block += count(t);
    if (track < 1 || index >= count(track) || block >= blocks! || seen.has(block)) {
      throw new Error('Invalid or circular D64 sector chain.');
    }
    seen.add(block);
    return image.subarray(block * 256, (block + 1) * 256);
  }

  let track = 18, index = 1;
  while (track) {
    const directory = sector(track, index);
    for (let offset = 2; offset < 256; offset += 32) {
      if ((directory[offset] & 0x87) !== 0x82) continue;
      track = directory[offset + 1];
      index = directory[offset + 2];
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (track) {
        const data = sector(track, index);
        track = data[0];
        index = data[1];
        if (!track && !index) throw new Error('Invalid final D64 sector.');
        const chunk = data.subarray(2, track ? 256 : index + 1);
        chunks.push(chunk);
        size += chunk.length;
      }
      if (size <= 2 || size > 65538) throw new Error('Invalid D64 boot program size.');
      return Buffer.concat(chunks);
    }
    track = directory[0];
    index = directory[1];
  }
  throw new Error('No closed PRG file found on this D64.');
}
