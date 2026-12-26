import { checkD64, mountPath, parseDrives, type UltimateDrive } from './drives';
export * from './drives';
export * from './storage';

export interface UltimateInfo {
  api: string;
  product?: string;
  firmware?: string;
}

export function deviceHost(input: string): string {
  if (/^(?:[a-z0-9._-]+|\[[a-f0-9:]+\])(?::\d+)?$/i.test(input)) {
    try {
      const url = new URL('http://' + input);
      if (url.hostname && url.port !== '0') return url.host;
    } catch { /* Give the same guidance for invalid addresses and ports. */ }
  }
  throw new Error('Enter a hostname or IP address with an optional port, without a URL or path.');
}

export function sidSongs(bytes: Uint8Array): { count: number; start: number } {
  const header = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.length < 118 || !['PSID', 'RSID'].includes(header.toString('latin1', 0, 4))) {
    throw new Error('Expected a PSID or RSID file.');
  }
  const offset = header.readUInt16BE(6);
  const count = header.readUInt16BE(14);
  const start = header.readUInt16BE(16);
  if (offset < 118 || offset >= bytes.length || count < 1 || count > 256 || start < 1 || start > count) {
    throw new Error('Invalid SID data offset or song selection.');
  }
  return { count, start };
}

export type MachineCommand = 'pause' | 'resume' | 'reset' | 'reboot';
export class UnsupportedOperation extends Error {}

export class UltimateClient {
  private readonly host: string;

  constructor(host: string, private readonly password?: string, private readonly timeoutMs = 15000) {
    this.host = deviceHost(host);
  }

  async info(): Promise<UltimateInfo> {
    const { version } = await this.request('version');
    if (typeof version !== 'string' || !version) throw new Error('Incompatible Ultimate API version response.');
    const { product, firmware_version } = await this.request('info');
    return {
      api: version,
      product: typeof product === 'string' ? product : undefined,
      firmware: typeof firmware_version === 'string' ? firmware_version : undefined
    };
  }

  async drives(): Promise<UltimateDrive[]> {
    return parseDrives((await this.request('drives')).drives);
  }

  private async verifyDrive(expected: UltimateDrive): Promise<void> {
    const drive = (await this.drives()).find(d => d.id === expected.id);
    if (!drive?.enabled) throw new Error('Drive unavailable. Enable it on the Ultimate and refresh.');
    if (drive.image !== expected.image || drive.folder !== expected.folder) {
      throw new Error('Mounted media changed. Refresh and check the current image before continuing.');
    }
  }

  async mountLocal(drive: UltimateDrive, bytes: Uint8Array, name: string): Promise<void> {
    checkD64(name, bytes.length);
    await this.verifyDrive(drive);
    await this.upload(mountPath(drive.id), bytes, name);
  }

  async mountRemote(drive: UltimateDrive, image: string): Promise<void> {
    const path = mountPath(drive.id, image);
    await this.verifyDrive(drive);
    await this.request(path, undefined, 'PUT');
  }

  async eject(drive: UltimateDrive): Promise<void> {
    await this.verifyDrive(drive);
    if (!drive.image) throw new Error('The drive is empty.');
    await this.request(`drives/${drive.id}:remove`, undefined, 'PUT');
  }

  async machine(command: MachineCommand): Promise<void> {
    // Validate at runtime too. The command can arrive over JSON-RPC.
    if (!['pause', 'resume', 'reset', 'reboot'].includes(command)) {
      throw new Error('Invalid machine command.');
    }
    await this.request('machine:' + command, undefined, 'PUT');
  }

  async runCrt(bytes: Uint8Array, filename: string): Promise<void> {
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    const header = data.length >= 64 ? data.readUInt32BE(16) : 0;
    if (!/\.crt$/i.test(filename) || data.toString('latin1', 0, 16) !== 'C64 CARTRIDGE   ' ||
        header < 64 || header >= data.length) {
      throw new Error('Expected a C64 CRT cartridge with a CHIP packet.');
    }
    for (let offset = header; offset < data.length;) {
      if (offset + 16 > data.length || data.toString('latin1', offset, offset + 4) !== 'CHIP') {
        throw new Error('Missing CRT CHIP packet.');
      }
      const length = data.readUInt32BE(offset + 4);
      if (length <= 16 || length + offset > data.length || data.readUInt16BE(offset + 14) > length - 16) {
        throw new Error('Invalid CRT CHIP packet length.');
      }
      offset += length;
    }
    await this.upload('runners:run_crt', bytes, filename);
  }

  async runPrg(bytes: Uint8Array, filename: string): Promise<void> {
    if (bytes.length <= 2 || bytes.length > 65538 || !/\.prg$/i.test(filename)) {
      throw new Error('Expected a PRG with a load address and 1 to 65536 bytes of program data.');
    }
    await this.upload('runners:run_prg', bytes, filename);
  }

  async playSid(bytes: Uint8Array, filename: string, song?: number): Promise<void> {
    const { count } = sidSongs(bytes);
    if (song !== undefined && (!Number.isInteger(song) || song < 1 || song > count)) {
      throw new Error('Select a song from 1 to ' + count + '.');
    }
    await this.upload('runners:sidplay' + (song === undefined ? '' : '?songnr=' + song), bytes, filename);
  }

  private async upload(path: string, bytes: Uint8Array, filename: string): Promise<void> {
    const body = new FormData();
    body.append('file', new Blob([Uint8Array.from(bytes)], { type: 'application/octet-stream' }), filename);
    await this.request(path, body);
  }

  private async request(path: string, body?: FormData, method = body ? 'POST' : 'GET'): Promise<Record<string, unknown>> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const unknown = method !== 'GET' ? ' Execution status unknown. Check the device before retrying.' : '';
    let response: Response;
    try {
      response = await fetch(`http://${this.host}/v1/${path}`, {
        method, body, signal, redirect: 'manual',
        headers: this.password ? { 'X-Password': this.password } : {}
      });
    } catch {
      throw new Error((signal.aborted ? 'Connection timed out.' : 'Cannot reach the Ultimate device.') + unknown);
    }
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw new Error('Access denied. Check the network password.');
      if ([404, 405, 501].includes(response.status)) throw new UnsupportedOperation('Incompatible device or unsupported Ultimate API operation.');
      throw new Error(`Ultimate returned HTTP ${response.status}.` + unknown);
    }
    const result = await response.json().catch(() => undefined) as Record<string, unknown> | undefined;
    if (!Array.isArray(result?.errors) || !result.errors.every(e => typeof e === 'string')) {
      throw new Error((signal.aborted ? 'Connection timed out.' : 'Invalid Ultimate API response.') + unknown);
    }
    if (result.errors.length) {
      const message = result.errors.join(', ');
      throw new Error(this.password ? message.split(this.password).join('[redacted]') : message);
    }
    return result;
  }
}
