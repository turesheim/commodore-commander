import { AbstractDialog } from '@theia/core/lib/browser';
import type { Message } from '@theia/core/lib/browser/widgets/widget';
import type { UltimateInfo } from '@commodore-commander/ultimate-runtime';
import type { UltimateProfile, UltimateService } from '../common/ultimate-service';
import { suggestDeviceId } from '../common/ultimate-profiles';

export function connectionDetails(info: UltimateInfo): string {
  return [info.product, info.firmware && `Firmware ${info.firmware}`, `API ${info.api}`].filter(Boolean).join(' · ');
}

export class UltimateDeviceDialog extends AbstractDialog<UltimateProfile> {
  private readonly address = document.createElement('input');
  private readonly displayName = document.createElement('input');
  private readonly deviceId = document.createElement('input');
  private readonly password = document.createElement('input');
  private readonly status = document.createElement('div');
  private readonly test = this.createButton('Test Connection');
  private revision = 0;

  constructor(
    private readonly service: UltimateService,
    private readonly profiles: readonly UltimateProfile[],
    private readonly existing?: UltimateProfile,
    requestedId?: string
  ) {
    super({ title: existing ? 'Edit C64 Ultimate' : 'Add C64 Ultimate', maxWidth: 480 });
    const form = document.createElement('div');
    form.style.cssText = 'display:grid;gap:12px;width:min(400px,70vw);padding:4px 0';
    this.contentNode.appendChild(form);
    const field = (input: HTMLInputElement, caption: string, placeholder: string) => {
      const label = document.createElement('label');
      label.style.cssText = 'display:grid;gap:5px';
      input.className = 'theia-input';
      input.style.cssText = 'width:100%;box-sizing:border-box;min-height:27px';
      input.spellcheck = false;
      input.placeholder = placeholder;
      label.append(caption, input);
      form.appendChild(label);
    };
    this.displayName.value = existing?.name ?? requestedId ?? 'C64 Ultimate';
    this.address.value = existing?.host ?? '';
    const network = document.createElement('div');
    network.style.cssText = 'line-height:1.45;color:var(--theia-descriptionForeground)';
    network.id = 'cc-ultimate-network-help';
    network.textContent = 'On the C64U, press Commodore + RESTORE. Open Wired Network Setup for Ethernet or Wi-Fi Network Setup to join the same network as this computer. Enter the Active IP address below.';
    this.address.setAttribute('aria-describedby', network.id);
    this.password.type = 'password';
    this.password.autocomplete = 'new-password';
    this.deviceId.value = existing?.id ?? requestedId ?? '';
    this.deviceId.readOnly = !!this.deviceId.value;
    field(this.displayName, 'Device name', 'Office');
    form.appendChild(network);
    field(this.address, 'Hostname or IP address', 'c64u.local');
    field(this.password, 'Network password (optional)', 'Leave blank to use the saved password');
    field(this.deviceId, 'Device ID for launch configurations', '');
    const hint = document.createElement('div');
    hint.style.cssText = 'color:var(--theia-descriptionForeground);line-height:1.4';
    hint.textContent = 'Use a trusted network. The device uses plain HTTP. Testing the connection does not reset it.';
    this.status.setAttribute('role', 'status');
    this.status.style.cssText = 'overflow-wrap:anywhere;line-height:1.4';
    this.test.classList.add('secondary');
    this.test.style.justifySelf = 'start';
    this.test.onclick = () => void this.testConnection();
    form.append(hint, this.test, this.status);
    this.appendCloseButton();
    this.appendAcceptButton(existing ? 'Save Changes' : 'Add Device');
    form.oninput = () => this.changed();
    this.changed();
  }

  private changed(): void {
    this.revision++;
    this.status.textContent = '';
    this.test.disabled = !this.address.value.trim();
    this.deviceId.placeholder = suggestDeviceId(this.displayName.value, this.profiles);
    this.update();
  }

  protected override onActivateRequest(_msg: Message): void {
    this.address.focus();
  }

  protected override handleEnter(event: KeyboardEvent): boolean | void {
    if (event.target === this.test) return false;
    return super.handleEnter(event);
  }

  get value(): UltimateProfile {
    return {
      name: this.displayName.value.trim(),
      host: this.address.value.trim(),
      id: this.deviceId.value.trim() || this.deviceId.placeholder
    };
  }

  get networkPassword(): string {
    return this.password.value;
  }

  protected override isValid(profile: UltimateProfile): string {
    if (!profile.name) return 'Enter a device name.';
    if (!this.existing && this.profiles.some(p => p.id === profile.id)) return 'That device ID is in use.';
    if (!profile.host) return 'Enter a hostname or IP address.';
    return '';
  }

  protected override async accept(): Promise<void> {
    const revision = this.revision;
    if (this.isValid(this.value)) return;
    try {
      const host = await this.service.validateHost(this.value.host);
      if (this.isAttached && this.revision === revision) {
        this.address.value = host;
        await super.accept();
      }
    } catch (error) {
      if (revision === this.revision) this.setErrorMessage(String(error));
    }
  }

  private async testConnection(): Promise<void> {
    const revision = this.revision;
    this.test.disabled = true;
    this.status.textContent = 'Connecting…';
    try {
      const info = await this.service.info(this.value.host, this.networkPassword || undefined);
      if (revision === this.revision) this.status.textContent = 'Connected · ' + connectionDetails(info);
    } catch (error) {
      if (revision === this.revision) this.status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (revision === this.revision) this.test.disabled = false;
    }
  }
}
