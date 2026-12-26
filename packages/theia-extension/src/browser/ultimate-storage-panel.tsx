import * as React from 'react';
import URI from '@theia/core/lib/common/uri';
import { ConfirmDialog } from '@theia/core/lib/browser';
import type { FileDialogService } from '@theia/filesystem/lib/browser';
import type { DeviceEntry, UltimateDrive } from '@commodore-commander/ultimate-runtime';
import type { DiskSource, UltimateProfile, UltimateService } from '../common/ultimate-service';

interface Props {
  device: UltimateProfile;
  service: UltimateService;
  dialogs: FileDialogService;
}

export function UltimateStoragePanel({ device, service, dialogs }: Props): React.ReactElement {
  const { host } = device;
  const [drives, setDrives] = React.useState<UltimateDrive[]>();
  const [selected, select] = React.useState('a');
  const [entries, setEntries] = React.useState<DeviceEntry[]>();
  const [folder, setFolder] = React.useState('/');
  const [busy, setBusy] = React.useState('');
  const [message, setMessage] = React.useState('');
  const [upload, setUpload] = React.useState<{ token: string; percent: number }>();
  const drive = drives?.find(d => d.id === selected);
  const target = `${device.name} (${host})`;
  const path = (name: string) => (folder === '/' ? '' : folder) + '/' + name;

  async function perform(label: string, action: () => Promise<void>) {
    setBusy(label);
    setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(''); }
  }

  async function refresh() {
    setDrives(undefined);
    const result = await service.drives(host);
    setDrives(result);
    if (!result.some(d => d.enabled && d.id === selected)) select(result.find(d => d.enabled)?.id ?? 'a');
  }

  async function browse(directory: string) {
    const files = await service.listStorage(host, directory);
    setFolder(directory);
    setEntries(files.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)));
  }

  async function changeDisk(source?: DiskSource) {
    if (!drive?.enabled) return;
    const current = drive.image
      ? ` ${source ? 'This replaces' : 'Current image is'} ${drive.image}. Unsaved changes may be lost.` : '';
    const image = source && ('devicePath' in source ? 'Device ' + source.devicePath : 'Local ' + new URI(source.localUri).path.toString());
    const action = image ? `Mount ${image} write-protected on` : 'Eject disk from';
    if (!await new ConfirmDialog({
      title: image ? 'Mount D64' : 'Eject disk',
      msg: `${action} ${target}, drive ${selected.toUpperCase()}?${current}`,
      ok: image ? 'Mount' : 'Eject', cancel: 'Cancel'
    }).open()) return;
    setDrives(undefined);
    if (source) await service.mount(host, drive, source);
    else await service.eject(host, drive);
    await refresh();
  }

  async function localDisk() {
    const file = await dialogs.showOpenDialog({ title: 'Mount local D64', canSelectFolders: false,
      canSelectFiles: true, filters: { 'C64 disk image': ['d64'] } });
    if (file) await changeDisk({ localUri: file.toString() });
  }

  async function transfer() {
    const file = await dialogs.showOpenDialog({ title: 'Upload local file to Ultimate', canSelectFolders: false,
      canSelectFiles: true, openLabel: 'Select' });
    if (!file) return;
    const name = file.path.base;
    const conflict = entries?.find(entry => entry.name.toLowerCase() === name.toLowerCase());
    if (conflict?.directory) throw new Error('A directory already uses this name.');
    if (!await new ConfirmDialog({
      title: conflict ? 'Overwrite device file?' : 'Upload file',
      msg: `Local ${file.path.toString()} → ${target} ${path(name)}.${conflict ? ' Replace the existing device file?' : ''}`,
      ok: conflict ? 'Overwrite' : 'Upload', cancel: 'Cancel'
    }).open()) return;
    const token = crypto.randomUUID();
    setUpload({ token, percent: 0 });
    const timer = window.setInterval(() => {
      void service.uploadProgress(token).then(percent => {
        if (typeof percent === 'number') setUpload(old => old?.token === token ? { token, percent } : old);
      }).catch(() => undefined);
    }, 300);
    try {
      await service.uploadFile(host, folder, file.toString(), !!conflict, token);
    } finally {
      window.clearInterval(timer);
      setUpload(undefined);
    }
    setMessage(`Uploaded ${path(name)}.`);
    await browse(folder);
  }

  return <details style={{ marginTop: 12 }}>
    <summary style={{ cursor: 'pointer' }}>Drives and storage</summary>
    <fieldset disabled={!!busy} style={{ border: 0, padding: '8px 0', minWidth: 0 }}>
      <button className="theia-button secondary" onClick={() => perform('Checking drives…', refresh)}>
        {drives ? 'Refresh drives' : 'Check drives'}
      </button>
      {drives && !drives.length && <div>No supported drives reported.</div>}
      {drives?.map(d => <label key={d.id} style={{ display: 'block' }}>
        <input type="radio" name={'drive-' + device.id} disabled={!d.enabled}
          checked={d.enabled && selected === d.id} onChange={() => select(d.id)}/>
        {d.id.toUpperCase()} · {d.type} #{d.bus} · {!d.enabled ? 'Disabled on device' : d.image || 'Empty'}
      </label>)}
      {drive?.enabled && <>
        <button className="theia-button" onClick={() => perform('Mounting…', localDisk)}>Mount local D64…</button>
        <button className="theia-button secondary" disabled={!drive.image}
          onClick={() => perform('Ejecting…', () => changeDisk())}>Eject…</button>
        <div>New mounts are write-protected.</div>
      </>}
      <hr/>
      <div>Device storage uses unencrypted FTP. Use a trusted network.</div>
      <button className="theia-button secondary" onClick={() => perform('Reading device…', () => browse(folder))}>
        {entries ? 'Refresh folder' : 'Browse device'}
      </button>
      {entries && <>
        <div>Device · {folder}</div>
        {folder !== '/' && <button className="theia-button secondary" onClick={() =>
          perform('Reading device…', () => browse(folder.slice(0, folder.lastIndexOf('/')) || '/'))}>Up</button>}
        <button className="theia-button" onClick={() => perform('Uploading…', transfer)}>Upload local file…</button>
        <div>Only D64 images can be mounted. Select an enabled drive first.</div>
        <div style={{ maxHeight: 280, overflow: 'auto' }}>
          {entries.map(e => <div key={e.name}>
            {e.directory ? <button className="theia-button secondary" onClick={() =>
              perform('Reading device…', () => browse(path(e.name)))}>{e.name}/</button> :
              <>{e.name} · {e.size.toLocaleString()} B { /\.d64$/i.test(e.name) &&
                <button className="theia-button secondary" disabled={!drive?.enabled} onClick={() =>
                  perform('Mounting…', () => changeDisk({ devicePath: path(e.name) }))}>Mount…</button>}</>}
          </div>)}
        </div>
      </>}
    </fieldset>
    <div role="status">{busy || message}</div>
    {upload && <><progress value={upload.percent} max={100}/> {upload.percent}%
      <button className="theia-button secondary" onClick={() => service.cancelUpload(upload.token)}>Cancel</button></>}
  </details>;
}
