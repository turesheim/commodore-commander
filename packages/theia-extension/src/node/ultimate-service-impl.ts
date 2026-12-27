import { randomUUID } from 'node:crypto';
import { UltimateMonitor } from '@commodore-commander/ultimate-runtime';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkD64, devicePath, UltimateStorage, type UltimateDrive, deviceHost, sidSongs, UltimateClient, UnsupportedOperation, type MachineCommand } from '@commodore-commander/ultimate-runtime';
import { loadKickAssemblerDebugInfo } from '@commodore-commander/debug-adapter';
import { resolveMemoryAddress, type MemorySnapshot } from '../common/ultimate-memory';
import { KeyStoreService } from '@theia/core/lib/common/key-store';
import { inject, injectable } from '@theia/core/shared/inversify';
import type { DiskSource, UltimateService } from '../common/ultimate-service';

const SERVICE = 'commodore-commander.ultimate';

@injectable()
export class UltimateServiceImpl implements UltimateService {
  constructor(@inject(KeyStoreService) private readonly keys: Pick<KeyStoreService, 'getPassword' | 'setPassword' | 'deletePassword'>) {}

  private active?: { token: string; monitor: UltimateMonitor; starting: Promise<void> };

  async startMonitor(host: string): Promise<string> {
    const account = deviceHost(host);
    const password = await this.keys.getPassword(SERVICE, account);
    if (this.active) throw new Error('Another hardware monitor is active. Stop it first.');
    const token = randomUUID();
    const monitor = new UltimateMonitor(new UltimateClient(account, password, 3000));
    const starting = monitor.start(account, () => this.onStop());
    this.active = { token, monitor, starting };
    try {
      await starting;
      return token;
    } catch (error) {
      await this.stopMonitor(token);
      throw error;
    }
  }

  async readMonitor(token: string) {
    if (this.active?.token !== token || !this.active) return;
    return this.active.monitor.read();
  }

  async stopMonitor(token: string): Promise<void> {
    const active = this.active;
    if (!active || active.token !== token) return;
    await active.starting.catch(() => undefined);
    try { await active.monitor.stop(); }
    finally { if (this.active === active) this.active = undefined; }
  }

  onStop(): void {
    if (this.active) void this.stopMonitor(this.active.token).catch(error => console.warn(String(error)));
  }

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

  private readonly transfers = new Map<string, { controller: AbortController; percent: number }>();

  async #storage(host: string): Promise<UltimateStorage> {
    const account = deviceHost(host);
    const hostname = new URL('http://' + account).hostname.replace(/^\[|\]$/g, '');
    return new UltimateStorage(hostname, await this.keys.getPassword(SERVICE, account));
  }

  async listStorage(host: string, folder: string) {
    return (await this.#storage(host)).list(folder);
  }

  async uploadFile(host: string, folder: string, localUri: string, overwrite: boolean, token: string): Promise<void> {
    if (this.transfers.has(token)) throw new Error('Transfer already in progress.');
    const transfer = { controller: new AbortController(), percent: 0 };
    this.transfers.set(token, transfer);
    try {
      const path = fileURLToPath(localUri);
      const file = await stat(path);
      if (!file.isFile() || !file.size || file.size > 16 * 1024 * 1024) throw new Error('Select a nonempty file up to 16 MiB.');
      const data = await readFile(path);
      if (data.length !== file.size) throw new Error('Local file changed. Try again.');
      if (extname(path).toLowerCase() === '.d64') checkD64(path, data.length);
      await (await this.#storage(host)).upload(folder, basename(path), data, overwrite === true,
        transfer.controller.signal, bytes => { transfer.percent = Math.min(99, Math.floor(bytes * 100 / data.length)); });
    } finally {
      this.transfers.delete(token);
    }
  }

  async uploadProgress(token: string): Promise<number | undefined> {
    return this.transfers.get(token)?.percent;
  }

  async cancelUpload(token: string): Promise<void> {
    this.transfers.get(token)?.controller.abort();
  }

  async readMemory(host: string, expression: string, length: number, debugUri?: string): Promise<MemorySnapshot> {
    let debug;
    if (debugUri) {
      const path = fileURLToPath(debugUri);
      if (extname(path).toLowerCase() !== '.dbg') throw new Error('Choose a KickAssembler .dbg file.');
      debug = await loadKickAssemblerDebugInfo(path).catch(() => {
        throw new Error(`Cannot read ${path}. Rebuild with debugDump enabled or choose another .dbg file.`);
      });
    }
    const resolved = resolveMemoryAddress(expression, debug);
    const bytes = await (await this.#client(host)).readMemory(resolved.address, length);
    return { ...resolved, bytes, captured: Date.now() };
  }

  async drives(host: string) {
    return (await this.#client(host)).drives();
  }

  async mount(host: string, drive: UltimateDrive, source: DiskSource): Promise<void> {
    const client = await this.#client(host);
    if ('localUri' in source) {
      const { bytes, filename } = await localFile(source.localUri, '.d64');
      await client.mountLocal(drive, bytes, filename);
    } else {
      const path = devicePath(source.devicePath);
      const entries = await this.listStorage(host, posix.dirname(path));
      const image = entries.find(entry => !entry.directory && entry.name === posix.basename(path));
      if (!image) throw new Error('Device image no longer available. Refresh the directory.');
      checkD64(path, image.size);
      await client.mountRemote(drive, path);
    }
  }

  async eject(host: string, drive: UltimateDrive): Promise<void> {
    await (await this.#client(host)).eject(drive);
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

  async machine(host: string, command: MachineCommand): Promise<boolean> {
    return supported((await this.#client(host)).machine(command));
  }

  async runCrt(host: string, resourceUri: string): Promise<boolean> {
    const { bytes, filename } = await localFile(resourceUri, '.crt');
    return supported((await this.#client(host)).runCrt(bytes, filename));
  }

  async runDisk(host: string, resourceUri: string, drive: UltimateDrive): Promise<void> {
    const { bytes, filename } = await localFile(resourceUri, '.d64');
    await (await this.#client(host)).runDisk(drive, bytes, filename);
  }

  async runPrg(host: string, resourceUri: string): Promise<void> {
    const { bytes, filename } = await localFile(resourceUri, '.prg');
    await (await this.#client(host)).runPrg(bytes, filename);
  }
}

async function supported(operation: Promise<void>): Promise<boolean> {
  try {
    await operation;
    return true;
  } catch (error) {
    if (error instanceof UnsupportedOperation) return false;
    throw error;
  }
}

async function localFile(resourceUri: string, extension: '.sid' | '.prg' | '.crt' | '.d64') {
  const path = fileURLToPath(resourceUri);
  const kind = extension.slice(1).toUpperCase();
  if (extname(path).toLowerCase() !== extension) throw new Error(`Select a local ${kind} file.`);
  const file = await stat(path);
  const maxSize = extension === '.d64' ? 802 * 257 : extension === '.crt' ? 16 * 1024 * 1024 : extension === '.sid' ? 65538 + 124 : 65538;
  if (!file.isFile() || file.size > maxSize) throw new Error(`Invalid ${kind} file or size.`);
  return { bytes: await readFile(path), filename: basename(path) };
}
