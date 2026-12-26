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

export function checkD64(name: string, size: number): void {
  if (!/\.d64$/i.test(name) || ![683, 768, 802].some(n => size === n * 256 || size === n * 257)) {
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
