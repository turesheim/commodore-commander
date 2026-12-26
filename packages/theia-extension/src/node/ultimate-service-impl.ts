import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deviceHost, sidSongs, UltimateClient } from '@commodore-commander/ultimate-runtime';
import { KeyStoreService } from '@theia/core/lib/common/key-store';
import { inject, injectable } from '@theia/core/shared/inversify';
import type { UltimateService } from '../common/ultimate-service';

const SERVICE = 'commodore-commander.ultimate';

@injectable()
export class UltimateServiceImpl implements UltimateService {
  constructor(@inject(KeyStoreService) private readonly keys: Pick<KeyStoreService, 'getPassword' | 'setPassword' | 'deletePassword'>) {}

  async validateHost(host: string): Promise<string> {
    return deviceHost(host);
  }

  async setPassword(host: string, password: string): Promise<void> {
    const account = deviceHost(host);
    if (password) await this.keys.setPassword(SERVICE, account, password);
    else await this.keys.deletePassword(SERVICE, account);
  }

  async #client(host: string): Promise<UltimateClient> {
    const account = deviceHost(host);
    return new UltimateClient(account, await this.keys.getPassword(SERVICE, account));
  }

  async info(host: string, password?: string) {
    const client = password === undefined ? await this.#client(host) : new UltimateClient(host, password);
    return client.info();
  }

  async sidSongs(resourceUri: string) {
    return sidSongs((await localFile(resourceUri, '.sid')).bytes);
  }

  async playSid(host: string, resourceUri: string, song?: number): Promise<void> {
    const { bytes, filename } = await localFile(resourceUri, '.sid');
    await (await this.#client(host)).playSid(bytes, filename, song);
  }

  async runPrg(host: string, resourceUri: string): Promise<void> {
    const { bytes, filename } = await localFile(resourceUri, '.prg');
    await (await this.#client(host)).runPrg(bytes, filename);
  }
}

async function localFile(resourceUri: string, extension: '.sid' | '.prg') {
  const path = fileURLToPath(resourceUri);
  const kind = extension.slice(1).toUpperCase();
  if (extname(path).toLowerCase() !== extension) throw new Error(`Select a local ${kind} file.`);
  const file = await stat(path);
  const maxSize = extension === '.sid' ? 65538 + 124 : 65538;
  if (!file.isFile() || file.size > maxSize) throw new Error(`Invalid ${kind} file or size.`);
  return { bytes: await readFile(path), filename: basename(path) };
}
