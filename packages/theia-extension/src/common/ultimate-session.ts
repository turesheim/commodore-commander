import type { MachineCommand, UltimateDrive, UltimateInfo } from '@commodore-commander/ultimate-runtime';
import type { UltimateService } from './ultimate-service';

export type DeviceAction = MachineCommand | 'cartridge';

// One session per endpoint. A refresh only reads version and device info.
// The API does not advertise individual commands, so learn from explicit
// unsupported responses and reconsider them only after a firmware change.
export class UltimateSession {
  info?: UltimateInfo;
  checkedAt?: number;
  lastProgram?: string;
  busy = false;
  error?: string;
  readonly unsupported = new Set<DeviceAction>();

  constructor(readonly host: string, private readonly service: UltimateService,
    private readonly changed: () => void) {}

  get current(): boolean {
    return !!this.checkedAt && !this.error && Date.now() - this.checkedAt < 60000;
  }

  async refresh(): Promise<void> {
    await this.execute(async () => {
      const info = await this.service.info(this.host);
      if (info.firmware !== this.info?.firmware || info.api !== this.info?.api) this.unsupported.clear();
      this.info = info;
      this.checkedAt = Date.now();
      this.error = undefined;
    });
  }

  async control(command: MachineCommand, confirm: () => Promise<boolean | undefined>): Promise<boolean> {
    if (!this.current) throw new Error('Refresh the device before using machine controls.');
    return this.action(command, confirm, () => this.service.machine(this.host, command));
  }

  async cartridge(uri: string, confirm: () => Promise<boolean | undefined>): Promise<boolean> {
    return this.action('cartridge', confirm, () => this.service.runCrt(this.host, uri));
  }

  async runProgram(uri: string, drive?: UltimateDrive): Promise<void> {
    await this.execute(async () => {
      if (drive) await this.service.runDisk(this.host, uri, drive);
      else await this.service.runPrg(this.host, uri);
      this.lastProgram = uri;
    });
  }

  private async action(command: DeviceAction, confirm: () => Promise<boolean | undefined>,
    send: () => Promise<boolean>): Promise<boolean> {
    if (this.unsupported.has(command)) throw new Error(`Device does not support ${command}.`);
    if (!await confirm()) return false;
    await this.execute(async () => {
      if (!await send()) this.unsupported.add(command);
    });
    if (this.unsupported.has(command)) throw new Error(`Device does not support ${command}.`);
    return true;
  }

  private async execute(operation: () => Promise<void>): Promise<void> {
    if (this.busy) throw new Error('Another device operation is in progress.');
    this.busy = true;
    this.changed();
    try {
      await operation();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      this.busy = false;
      this.changed();
    }
  }
}
