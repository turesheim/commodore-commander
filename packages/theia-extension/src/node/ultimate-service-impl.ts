import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deviceHost, UltimateClient } from '@commodore-commander/ultimate-runtime';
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

  async info(host: string) {
    return (await this.#client(host)).info();
  }

  async runPrg(host: string, resourceUri: string): Promise<void> {
    const path = fileURLToPath(resourceUri);
    if (extname(path).toLowerCase() !== '.prg') throw new Error('Select a local PRG file.');
    const file = await stat(path);
    if (!file.isFile() || file.size > 65538) throw new Error('Invalid PRG file or size.');
    const bytes = await readFile(path);
    await (await this.#client(host)).runPrg(bytes, basename(path));
  }
}
