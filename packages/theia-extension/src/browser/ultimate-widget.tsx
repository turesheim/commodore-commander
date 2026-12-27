import * as React from 'react';
import { codicon, ReactWidget } from '@theia/core/lib/browser';
import { AbstractViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { CommandRegistry, CommandService } from '@theia/core/lib/common';
import { PreferenceService } from '@theia/core/lib/common/preferences';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { UltimateMemoryPanel } from './ultimate-memory-panel';
import { UltimateStoragePanel } from './ultimate-storage-panel';
import { UltimateService, type UltimateProfile } from '../common/ultimate-service';
import { DEVICES, UltimateContribution } from './ultimate-contribution';
import { connectionDetails } from './ultimate-device-dialog';

@injectable()
export class UltimateWidget extends ReactWidget {
  static readonly ID = 'commodore-ultimate-devices';
  @inject(UltimateService) private readonly service!: UltimateService;
  @inject(UltimateContribution) private readonly ultimate!: UltimateContribution;
  @inject(PreferenceService) private readonly preferences!: PreferenceService;
  @inject(CommandService) private readonly commands!: CommandService;
  @inject(FileDialogService) private readonly dialogs!: FileDialogService;
  @inject(FileService) private readonly files!: FileService;
  private devices: UltimateProfile[] = [];
  private problem?: string;

  @postConstruct()
  protected init(): void {
    this.id = UltimateWidget.ID;
    this.title.label = 'C64 Ultimate';
    this.title.iconClass = codicon('device-desktop');
    this.title.closable = true;
    this.node.style.overflow = 'auto';
    this.toDispose.push(this.preferences.onPreferenceChanged(change => {
      if (change.preferenceName === DEVICES) void this.load();
    }));
    this.toDispose.push(this.ultimate.onDidChange(() => this.update()));
    const timer = window.setInterval(() => { if (this.isVisible) this.update(); }, 5000);
    this.toDispose.push({ dispose: () => window.clearInterval(timer) });
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.devices = await this.ultimate.profiles();
      this.problem = undefined;
    } catch (error) {
      this.devices = [];
      this.problem = String(error);
    }
    this.update();
  }

  protected render(): React.ReactNode {
    return <div style={{ padding: 12, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
      {this.problem && <p role="alert">{this.problem}</p>}
      {!this.devices.length && <p>Add a C64 Ultimate to check its firmware and control the machine.</p>}
      {this.devices.map(device => this.card(device))}
      <button className="theia-button" onClick={() => this.commands.executeCommand('commodoreCommander.ultimate.add')}>
        Add Device
      </button>
    </div>;
  }

  private card(device: UltimateProfile): React.ReactNode {
    const session = this.ultimate.session(device.host);
    const status = session.busy ? 'Working…' : session.error ? 'Unavailable' :
      session.current ? 'Connected' : session.info ? 'Stale' : 'Not checked';
    const last = session.lastProgram && new URI(session.lastProgram);
    return <section key={device.id} style={{ borderBottom: '1px solid var(--theia-panel-border)', paddingBottom: 14, marginBottom: 14 }}>
      <strong>{device.name}</strong> · {device.host}
      <div aria-live="polite">{status} {session.checkedAt && `· Checked ${new Date(session.checkedAt).toLocaleTimeString()}`}</div>
      {session.info && <div>{!session.current && 'Last known · '}{connectionDetails(session.info)}</div>}
      {session.error && <div role="alert" style={{ color: 'var(--theia-errorForeground)' }}>{session.error}</div>}
      <button className="theia-button secondary" disabled={session.busy}
        onClick={() => session.refresh().catch(() => this.update())}>Refresh</button>
      <p title={last ? last.path.toString() : undefined}>Last accepted program · {last ? last.path.base : 'None this session'}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        <button className="theia-button" disabled={!last || session.busy}
          onClick={() => last && this.rerun(device, last)}>Run last program…</button>
        <button className="theia-button secondary" disabled={session.busy || session.unsupported.has('cartridge')}
          onClick={() => this.chooseCartridge(device)}>Run cartridge…</button>
        {(['pause', 'resume', 'reset', 'reboot'] as const).map(command =>
          <button key={command} className="theia-button secondary"
            disabled={session.busy || !session.current || session.unsupported.has(command)}
            onClick={() => this.ultimate.control(device, command)}>
            {command[0].toUpperCase() + command.slice(1)}{['reset', 'reboot'].includes(command) && '…'}
          </button>)}
      </div>
      {!session.current && !session.busy && <div>Refresh to enable machine controls.</div>}
      {session.unsupported.size > 0 && <div>Unsupported by this device · {[...session.unsupported].join(', ')}</div>}
      <UltimateMemoryPanel key={'memory:' + device.host} host={device.host} service={this.service} dialogs={this.dialogs} />
      <UltimateStoragePanel key={device.host} device={device} service={this.service} dialogs={this.dialogs} />
    </section>;
  }

  private async chooseCartridge(device: UltimateProfile): Promise<void> {
    const uri = await this.dialogs.showOpenDialog({
      title: 'Choose a C64 cartridge', openLabel: 'Select', canSelectFiles: true,
      canSelectFolders: false, filters: { 'C64 cartridge': ['crt'] }
    });
    if (uri) await this.ultimate.runCartridge(uri, device.id);
  }

  private async rerun(device: UltimateProfile, uri: URI): Promise<void> {
    if (!await this.files.exists(uri)) {
      this.problem = `${uri.path.base} is no longer available. Build or select a program again.`;
      this.update();
      return;
    }
    this.problem = undefined;
    await this.ultimate.runProgram(uri, device.id);
  }
}

@injectable()
export class UltimateViewContribution extends AbstractViewContribution<UltimateWidget> {
  constructor() {
    super({ widgetId: UltimateWidget.ID, widgetName: 'C64 Ultimate',
      defaultWidgetOptions: { area: 'right' }, toggleCommandId: 'commodoreCommander.ultimate.toggle' });
  }

  override registerCommands(commands: CommandRegistry): void {
    super.registerCommands(commands);
    commands.registerCommand({ id: 'commodoreCommander.ultimate.view', category: 'C64 Ultimate', label: 'Show Devices' },
      { execute: () => this.openView({ activate: true, reveal: true }) });
  }
}
