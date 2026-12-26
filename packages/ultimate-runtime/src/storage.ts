import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { Client, FTPError } from 'basic-ftp';

export interface DeviceEntry {
  name: string;
  directory: boolean;
  size: number;
}

export function devicePath(path: string): string {
  if (path === '/') return path;
  if (!path.startsWith('/') || path.slice(1).split('/').some(part =>
    !part || part === '.' || part === '..' || /[\\:*?"<>|\x00-\x1f\x7f]/.test(part))) {
    throw new Error('Expected an absolute Ultimate device path without wildcards or traversal.');
  }
  return path;
}

function child(folder: string, name: string): string {
  if (name.includes('/')) throw new Error('Expected a filename.');
  return devicePath((folder === '/' ? '' : folder) + '/' + name);
}

export class UltimateStorage {
  constructor(private readonly hostname: string, private readonly password?: string, private readonly port = 21) {}

  private async connect<T>(operation: (ftp: Client) => Promise<T>): Promise<T> {
    const ftp = new Client(15000, { allowSeparateTransferHost: false });
    try {
      await ftp.access({ host: this.hostname, port: this.port, user: 'anonymous', password: this.password ?? '' });
      return await operation(ftp);
    } catch (error) {
      if (error instanceof FTPError) {
        if (error.code === 530) throw new Error('FTP access denied. Check the Ultimate network password.');
        throw new Error(`FTP error ${error.code}. Check the device path, free space and write protection.`);
      }
      if (error instanceof StorageError) throw error;
      throw new Error('FTP transfer failed. Check the connection and FTP service on the Ultimate.');
    } finally {
      ftp.close();
    }
  }

  async list(folder: string): Promise<DeviceEntry[]> {
    devicePath(folder);
    return this.connect(async ftp => (await ftp.list(folder))
      .filter(entry => entry.isDirectory || entry.isFile)
      .map(({ name, isDirectory, size }) => ({ name, directory: isDirectory, size })));
  }

  async upload(folder: string, name: string, data: Uint8Array, overwrite: boolean,
    signal: AbortSignal, progress: (bytes: number) => void): Promise<void> {
    const destination = child(devicePath(folder), name);
    const token = randomUUID();
    const staged = child(folder, 'cc-' + token + '.part');
    const backup = child(folder, 'cc-' + token + '.bak');
    const check = () => {
      if (signal.aborted) throw new StorageError('Upload cancelled. No destination file was replaced.');
    };
    check();
    await this.connect(async ftp => {
      const conflict = async () => {
        const entry = (await ftp.list(folder)).find(e => e.name.toLowerCase() === name.toLowerCase());
        if (entry && (!overwrite || !entry.isFile)) throw new StorageError('Destination exists. Refresh and confirm overwrite.');
        return entry;
      };
      await conflict();
      check();
      let pending = true;
      try {
        ftp.trackProgress(event => progress(event.bytes));
        const abort = () => ftp.close();
        signal.addEventListener('abort', abort, { once: true });
        try {
          await ftp.uploadFrom(Readable.from([Buffer.from(data)]), staged);
        } finally {
          signal.removeEventListener('abort', abort);
          ftp.trackProgress();
          check();
        }
        if (await ftp.size(staged) !== data.length) throw new StorageError('Incomplete upload. Destination unchanged.');
        const original = await conflict();
        check();
        // FAT does not support renaming onto an existing file. Preserve the
        // original until the verified temporary upload has its final name.
        const old = original && child(folder, original.name);
        if (old) {
          try { await ftp.rename(old, backup); }
          catch { throw new StorageError(`Could not back up the destination. Check write protection and look for ${backup}.`); }
        }
        try {
          await ftp.rename(staged, destination);
          pending = false;
        } catch (error) {
          if (old) {
            try { await ftp.rename(backup, old); }
            catch { throw new StorageError(`Replacement status unknown. Check the device for backup ${backup}.`); }
          }
          throw error;
        }
        if (old) {
          try { await ftp.remove(backup); }
          catch { throw new StorageError(`Upload completed. Check for leftover backup ${backup}.`); }
        }
      } finally {
        if (pending && !ftp.closed) await ftp.remove(staged).catch(() => undefined);
      }
    });
  }
}

class StorageError extends Error {}
