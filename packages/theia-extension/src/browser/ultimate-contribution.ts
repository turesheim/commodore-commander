import { ConfirmDialog } from '@theia/core/lib/browser';
import { CommandContribution, CommandRegistry, MessageService, QuickInputService } from '@theia/core/lib/common';
import { PreferenceContribution, PreferenceScope, PreferenceService } from '@theia/core/lib/common/preferences';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable } from '@theia/core/shared/inversify';
import { launchConfirmedPrg } from '../common/ultimate-launch';
import { UltimateProfile, UltimateService } from '../common/ultimate-service';

const DEVICES = 'commodoreCommander.ultimate.devices';
export const ultimatePreferences: PreferenceContribution = {
  schema: {
    scope: PreferenceScope.User,
    properties: {
      [DEVICES]: {
        type: 'array', default: [],
        description: 'C64 Ultimate devices. Use C64 Ultimate: Add Device or edit user settings. Set passwords separately.',
        items: {
          type: 'object', required: ['id', 'name', 'host'], additionalProperties: false,
          properties: { id: { type: 'string' }, name: { type: 'string' }, host: { type: 'string' } }
        }
      }
    }
  }
};

@injectable()
export class UltimateContribution implements CommandContribution {
  @inject(PreferenceService) private readonly preferences!: PreferenceService;
  @inject(QuickInputService) private readonly input!: QuickInputService;
  @inject(MessageService) private readonly messages!: MessageService;
  @inject(UltimateService) private readonly service!: UltimateService;

  registerCommands(commands: CommandRegistry): void {
    const category = 'C64 Ultimate';
    commands.registerCommand({ id: 'commodoreCommander.ultimate.add', category, label: 'Add Device' }, {
      execute: () => this.perform(() => this.add())
    });
    commands.registerCommand({ id: 'commodoreCommander.ultimate.test', category, label: 'Test Connection' }, {
      execute: () => this.perform(async () => {
        const device = await this.choose();
        if (!device) return;
        const info = await this.service.info(device.host);
        void this.messages.info([`${device.name} (${device.host})`, info.product,
          info.firmware && `Firmware ${info.firmware}`, `API ${info.api}`].filter(Boolean).join(' · '));
      })
    });
    commands.registerCommand({ id: 'commodoreCommander.ultimate.password', category, label: 'Set Network Password' }, {
      execute: () => this.perform(async () => {
        const device = await this.choose();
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

  private async profiles(): Promise<UltimateProfile[]> {
    await this.preferences.ready;
    const profiles = this.preferences.inspectInScope<UltimateProfile[]>(DEVICES, PreferenceScope.User) ?? [];
    if (!Array.isArray(profiles) || profiles.some(p => !p || [p.id, p.name, p.host].some(
      s => typeof s !== 'string' || !s.trim())) || new Set(profiles.map(p => p.id)).size !== profiles.length) {
      throw new Error(`Check ${DEVICES} in user settings. Each device needs a unique ID, name and host.`);
    }
    return profiles;
  }

  private async add(): Promise<void> {
    const id = (await this.input.input({ prompt: 'Device ID for launch configurations (e.g. office)' }))?.trim();
    if (!id) return;
    const name = (await this.input.input({ prompt: 'Device name', value: id }))?.trim();
    if (!name) return;
    const address = (await this.input.input({ prompt: 'Hostname or IP address' }))?.trim();
    if (!address) return;
    const host = await this.service.validateHost(address);
    const profiles = await this.profiles();
    if (profiles.some(p => p.id === id)) throw new Error('That device ID already exists.');
    await this.preferences.set(DEVICES, [...profiles, { id, name, host }], PreferenceScope.User);
    void this.messages.info(`Added ${name}. Use C64 Ultimate: Test Connection to check the device.`);
  }

  private async choose(id?: string): Promise<UltimateProfile | undefined> {
    const profiles = await this.profiles();
    if (!profiles.length) throw new Error('Run C64 Ultimate: Add Device first.');
    if (id !== undefined) {
      const profile = profiles.find(p => p.id === id);
      if (!profile) throw new Error('Unknown C64 Ultimate device ID. Check user settings.');
      return profile;
    }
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

  runPrg(uri: URI, deviceId?: string, prepare?: () => Promise<void>): Promise<void> {
    return this.perform(async () => {
      const device = await this.choose(deviceId);
      if (!device) return;
      await this.service.validateHost(device.host);
      const target = `${device.name} (${device.host})`;
      const dialog = new ConfirmDialog({
        title: 'Run on C64 Ultimate',
        msg: `Reset ${target} and run ${uri.path.base}? The current program will be lost.`,
        ok: 'Reset and Run', cancel: 'Cancel'
      });
      const sent = await launchConfirmedPrg(() => dialog.open(), prepare,
        () => this.service.runPrg(device.host, uri.toString()));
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
