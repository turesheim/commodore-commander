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

  private async request(path: string, body?: FormData): Promise<Record<string, unknown>> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const unknown = body ? ' Execution status unknown. Check the device before retrying.' : '';
    let response: Response;
    try {
      response = await fetch(`http://${this.host}/v1/${path}`, {
        method: body ? 'POST' : 'GET', body, signal, redirect: 'manual',
        headers: this.password ? { 'X-Password': this.password } : {}
      });
    } catch {
      throw new Error((signal.aborted ? 'Connection timed out.' : 'Cannot reach the Ultimate device.') + unknown);
    }
    if (!response.ok) {
      await response.body?.cancel();
      if ([401, 403].includes(response.status)) throw new Error('Access denied. Check the network password.');
      if ([404, 501].includes(response.status)) throw new Error('Incompatible device or unsupported Ultimate API operation.');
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
