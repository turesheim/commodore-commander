import { ConfirmDialog, type FrontendApplicationContribution } from '@theia/core/lib/browser';
import { Emitter, SelectionService, UriSelection, CommandContribution, CommandRegistry, MenuContribution, MenuModelRegistry, MessageService, QuickInputService } from '@theia/core/lib/common';
import { PreferenceContribution, PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { NavigatorContextMenu } from '@theia/navigator/lib/browser/navigator-contribution';
import { UltimateSession } from '../common/ultimate-session';
import type { MachineCommand } from '@commodore-commander/ultimate-runtime';
import { DebugMenus } from '@theia/debug/lib/browser/debug-frontend-application-contribution';
import { UltimateDeviceDialog, connectionDetails } from './ultimate-device-dialog';
import { chooseDevice } from '../common/ultimate-profiles';
import { launchConfirmedProgram } from '../common/ultimate-launch';
import { UltimateProfile, UltimateService } from '../common/ultimate-service';

export const DEVICES = 'commodoreCommander.ultimate.devices';
export const ultimatePreferences: PreferenceContribution = {
  schema: {
    scope: PreferenceScope.User,
    properties: {
      [DEVICES]: {
        type: 'array', default: [],
        description: 'C64 Ultimate devices. Manage devices under Run → C64 Ultimate.',
        items: {
          type: 'object', required: ['id', 'name', 'host'], additionalProperties: false,
          properties: { id: { type: 'string' }, name: { type: 'string' }, host: { type: 'string' } }
        }
      }
    }
  }
};

@injectable()
export class UltimateContribution implements CommandContribution, MenuContribution, FrontendApplicationContribution {
  @inject(PreferenceService) private readonly preferences!: PreferenceService;
  @inject(QuickInputService) private readonly input!: QuickInputService;
  @inject(MessageService) private readonly messages!: MessageService;
  @inject(UltimateService) private readonly service!: UltimateService;

  @inject(SelectionService) private readonly selection!: SelectionService;
  private readonly sessions = new Map<string, UltimateSession>();
  private readonly changes = new Emitter<void>();
  readonly onDidChange = this.changes.event;

  private monitoring?: Promise<string>;
  private stopping?: Promise<void>;

  async startMonitor(host: string): Promise<string> {
    if (this.stopping) await this.stopping;
    if (this.monitoring) throw new Error('A hardware monitor is already active.');
    this.monitoring = this.service.startMonitor(host);
    try { return await this.monitoring; }
    catch (error) { this.monitoring = undefined; throw error; }
  }

  readMonitor(token: string) {
    return this.service.readMonitor(token);
  }

  async stopMonitor(token: string): Promise<void> {
    if (this.stopping) return this.stopping;
    if (token !== await this.monitoring) return;
    this.monitoring = undefined;
    this.stopping = this.service.stopMonitor(token).finally(() => { this.stopping = undefined; });
    return this.stopping;
  }

  onWillStop() {
    if (!this.monitoring && !this.stopping) return;
    return {
      reason: 'Stop C64 Ultimate monitoring',
      action: async () => {
        try {
          if (this.monitoring) await this.stopMonitor(await this.monitoring);
          await this.stopping;
        } catch (error) {
          void this.messages.warn(String(error));
        }
        return true;
      }
    };
  }

  session(host: string): UltimateSession {
    let session = this.sessions.get(host);
    if (!session) {
      session = new UltimateSession(host, this.service, () => this.changes.fire());
      this.sessions.set(host, session);
    }
    return session;
  }

  registerMenus(menus: MenuModelRegistry): void {
    const group = [...DebugMenus.DEBUG_CONFIGURATION, 'commodore-ultimate'];
    menus.registerSubmenu(group, 'C64 Ultimate');
    menus.registerMenuAction(group, { commandId: 'commodoreCommander.ultimate.view', order: '0_view' });
    menus.registerMenuAction(NavigatorContextMenu.NAVIGATION, {
      commandId: 'commodoreCommander.ultimate.cartridge', order: '1_ultimate_crt'
    });
    for (const [order, action] of ['add', 'edit', 'test', 'password', 'remove'].entries()) {
      menus.registerMenuAction(group, { commandId: 'commodoreCommander.ultimate.' + action, order: String(order) });
    }
  }

  registerCommands(commands: CommandRegistry): void {
    const category = 'C64 Ultimate';
    const cartridge = (arg?: unknown) => {
      const uri = arg instanceof URI ? arg : UriSelection.getUri(this.selection.selection);
      return uri?.scheme === 'file' && uri.path.ext.toLowerCase() === '.crt' ? uri : undefined;
    };
    commands.registerCommand({ id: 'commodoreCommander.ultimate.cartridge', category, label: 'Run cartridge on C64 Ultimate…' }, {
      isVisible: arg => !!cartridge(arg),
      isEnabled: arg => !!cartridge(arg),
      execute: arg => this.runCartridge(cartridge(arg))
    });
    commands.registerCommand({ id: 'commodoreCommander.ultimate.add', category, label: 'Add Device' }, {
      execute: () => this.perform(async () => { await this.configureDevice(); })
    });
    commands.registerCommand({ id: 'commodoreCommander.ultimate.edit', category, label: 'Edit Device…' }, {
      execute: () => this.perform(async () => {
        const device = await this.pick(await this.profiles());
        if (device) await this.configureDevice(device);
      })
    });
    commands.registerCommand({ id: 'commodoreCommander.ultimate.remove', category, label: 'Remove Device…' }, {
      execute: () => this.perform(async () => {
        const device = await this.pick(await this.profiles());
        if (!device) return;
        if (!await new ConfirmDialog({
          title: 'Remove C64 Ultimate', msg: `Remove ${device.name} (${device.host}) from this computer?`,
          ok: 'Remove', cancel: 'Cancel'
        }).open()) return;
        const remaining = (await this.profiles()).filter(p => p.id !== device.id);
        await this.preferences.set(DEVICES, remaining, PreferenceScope.User);
        if (!remaining.some(p => p.host === device.host)) await this.service.setPassword(device.host, '');
      })
    });
    commands.registerCommand({ id: 'commodoreCommander.ultimate.test', category, label: 'Test Connection' }, {
      execute: () => this.perform(async () => {
        const device = await this.pick(await this.profiles());
        if (!device) return;
        const session = this.session(device.host);
        await session.refresh();
        const info = session.info!;
        void this.messages.info(`${device.name} (${device.host}) · ${connectionDetails(info)}`);
      })
    });
    commands.registerCommand({ id: 'commodoreCommander.ultimate.password', category, label: 'Set Network Password' }, {
      execute: () => this.perform(async () => {
        const device = await this.pick(await this.profiles());
        if (!device) return;
        const password = await this.input.input({
          password: true, prompt: `Network password for ${device.host}. Leave blank to remove.`
        });
        if (password === undefined) return;
        await this.service.setPassword(device.host, password);
        void this.messages.info(password ? 'Network password updated.' : 'Network password removed.');
      })
    });
  }

  runCartridge(uri?: URI, deviceId?: string): Promise<void> {
    return this.perform(async () => {
      if (!uri) return;
      const device = await this.choose(deviceId);
      if (!device) return;
      const target = `${device.name} (${device.host})`;
      const accepted = await this.session(device.host).cartridge(uri.toString(), () => new ConfirmDialog({
        title: 'Run cartridge on C64 Ultimate',
        msg: `Reset ${target} and start ${uri.path.base}? The current program will be lost. Reboot to restore the configured cartridge.`,
        ok: 'Reset and Run', cancel: 'Cancel'
      }).open());
      if (accepted) void this.messages.info(`${target} accepted ${uri.path.base}.`);
    });
  }

  control(device: UltimateProfile, command: MachineCommand): Promise<void> {
    return this.perform(async () => {
      const target = `${device.name} (${device.host})`;
      const accepted = await this.session(device.host).control(command, async () => {
        if (command === 'pause' || command === 'resume') return true;
        const reboot = command === 'reboot';
        return new ConfirmDialog({
          title: reboot ? 'Reboot C64 Ultimate' : 'Reset C64',
          msg: reboot
            ? `Reload the configured cartridge and reset ${target}? The current program will be lost.`
            : `Reset ${target} with the current cartridge? The current program will be lost.`,
          ok: reboot ? 'Reboot' : 'Reset', cancel: 'Cancel'
        }).open();
      });
      if (accepted) void this.messages.info(`${target} accepted ${command}.`);
    });
  }

  async profiles(): Promise<UltimateProfile[]> {
    await this.preferences.ready;
    const profiles = this.preferences.inspectInScope<UltimateProfile[]>(DEVICES, PreferenceScope.User) ?? [];
    if (!Array.isArray(profiles) || profiles.some(p => !p || [p.id, p.name, p.host].some(
      s => typeof s !== 'string' || !s.trim())) || new Set(profiles.map(p => p.id)).size !== profiles.length) {
      throw new Error(`Check ${DEVICES} in user settings. Each device needs a unique ID, name and host.`);
    }
    return profiles;
  }

  private async configureDevice(existing?: UltimateProfile, requestedId?: string): Promise<UltimateProfile | undefined> {
    const profiles = await this.profiles();
    const dialog = new UltimateDeviceDialog(this.service, profiles, existing, requestedId);
    const device = await dialog.open();
    if (!device) return undefined;
    const next = existing ? profiles.map(p => p.id === existing.id ? device : p) : [...profiles, device];
    if (dialog.networkPassword) await this.service.setPassword(device.host, dialog.networkPassword);
    await this.preferences.set(DEVICES, next, PreferenceScope.User);
    return device;
  }

  private async choose(id?: string): Promise<UltimateProfile | undefined> {
    const profiles = await this.profiles();
    return chooseDevice(profiles, id, requested => this.configureDevice(undefined, requested), () => this.pick(profiles));
  }

  private async pick(profiles: UltimateProfile[]): Promise<UltimateProfile | undefined> {
    if (!profiles.length) {
      void this.messages.info('Add a device under Run → C64 Ultimate → Add Device.');
      return undefined;
    }
    if (profiles.length === 1) return profiles[0];
    const selected = await this.input.pick(profiles.map(value => ({
      label: value.name, description: value.host, value
    })), { placeHolder: 'Select a C64 Ultimate' });
    return selected?.value;
  }

  playSid(uri: URI): Promise<void> {
    return this.perform(async () => {
      const { count, start } = await this.service.sidSongs(uri.toString());
      let song: number | undefined;
      if (count > 1) {
        const choices = Array.from({ length: count }, (_, i) => ({ label: 'Song ' + (i + 1), value: i + 1 }));
        const selected = await this.input.pick([{ label: `File default (song ${start})`, value: 0 }, ...choices],
          { placeHolder: `Play ${uri.path.base}` });
        if (!selected) return;
        song = selected.value || undefined;
      }
      const device = await this.choose();
      if (!device) return;
      const target = `${device.name} (${device.host})`;
      if (!await new ConfirmDialog({
        title: 'Play on C64 Ultimate',
        msg: `Interrupt the current program on ${target} and play ${uri.path.base}, song ${song ?? start}?`,
        ok: 'Play', cancel: 'Cancel'
      }).open()) return;
      await this.service.playSid(device.host, uri.toString(), song);
      void this.messages.info(`${target} accepted ${uri.path.base} for playback.`);
    });
  }

  runProgram(uri: URI, deviceId?: string, prepare?: () => Promise<void>): Promise<void> {
    return this.perform(async () => {
      const device = await this.choose(deviceId);
      if (!device) return;
      await this.service.validateHost(device.host);
      const target = `${device.name} (${device.host})`;
      const disk = uri.path.ext.toLowerCase() === '.d64';
      const drives = disk ? (await this.service.drives(device.host)).filter(d => d.enabled && d.bus === 8) : [];
      if (disk && drives.length !== 1) {
        throw new Error('Enable exactly one Ultimate drive as device 8 before running a disk image.');
      }
      const drive = drives[0];
      const replace = drive?.image ? ` This replaces ${drive.image}. Unsaved disk changes may be lost.` : '';
      const dialog = new ConfirmDialog({
        title: 'Run on C64 Ultimate',
        msg: drive
          ? `Mount ${uri.path.base} read-only on drive ${drive.id.toUpperCase()} (8) and reset ${target} to run its first PRG? The current program will be lost.${replace}`
          : `Reset ${target} and run ${uri.path.base}? The current program will be lost.`,
        ok: 'Reset and Run', cancel: 'Cancel'
      });
      const sent = await launchConfirmedProgram(() => dialog.open(), prepare,
        () => this.session(device.host).runProgram(uri.toString(), drive));
      if (!sent) return;
      void this.messages.info(`${target} accepted ${uri.path.base} for execution.`);
    });
  }

  private async perform(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      void this.messages.error(`C64 Ultimate: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
