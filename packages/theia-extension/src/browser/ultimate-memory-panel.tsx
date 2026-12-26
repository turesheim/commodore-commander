import * as React from 'react';
import type { FileDialogService } from '@theia/filesystem/lib/browser';
import type URI from '@theia/core/lib/common/uri';
import type { UltimateService } from '../common/ultimate-service';
import { changedOffsets, hex, type MemorySnapshot } from '../common/ultimate-memory';

interface Props {
  host: string;
  service: UltimateService;
  dialogs: FileDialogService;
}

export function UltimateMemoryPanel({ host, service, dialogs }: Props): React.ReactElement {
  const [expression, setExpression] = React.useState('$0400');
  const [length, setLength] = React.useState('64');
  const [build, setBuild] = React.useState<URI>();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [snapshot, setSnapshot] = React.useState<MemorySnapshot>();
  const [previous, setPrevious] = React.useState<MemorySnapshot>();

  function clear() {
    setSnapshot(undefined);
    setPrevious(undefined);
    setError('');
  }

  async function chooseBuild() {
    const file = await dialogs.showOpenDialog({
      title: 'Choose KickAssembler build symbols', canSelectFiles: true, canSelectFolders: false,
      filters: { 'KickAssembler debug dump': ['dbg'] }
    });
    if (file) {
      clear();
      setBuild(file);
    }
  }

  async function read() {
    setBusy(true);
    setError('');
    const baseline = snapshot ?? previous;
    setPrevious(baseline);
    setSnapshot(undefined);
    try {
      const next = await service.readMemory(host, expression, Number(length), build?.toString());
      setSnapshot(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return <details style={{ marginTop: 12 }}>
    <summary style={{ cursor: 'pointer' }}>Memory</summary>
    <fieldset disabled={busy} style={{ border: 0, minWidth: 0, padding: '8px 0' }}>
      <div>Live DMA read · The CPU can change bytes during a read.</div>
      <button className="theia-button secondary" onClick={chooseBuild}>Choose build (.dbg)…</button>
      {build && <div>{build.path.toString()} <button className="theia-button secondary"
        onClick={() => { clear(); setBuild(undefined); }}>Clear build</button></div>}
      <form onSubmit={e => { e.preventDefault(); void read(); }}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'end', marginTop: 6 }}>
        <label>Address or label
          <input className="theia-input" style={{ display: 'block', width: '15ch' }} required
            value={expression} onChange={e => { clear(); setExpression(e.target.value); }}/>
        </label>
        <label>Bytes
          <input className="theia-input" style={{ display: 'block', width: '9ch' }} type="number"
            min={1} max={4096} required value={length} onChange={e => { clear(); setLength(e.target.value); }}/>
        </label>
        <button className="theia-button" type="submit">{busy ? 'Reading…' : snapshot ? 'Refresh memory' : 'Read memory'}</button>
      </form>
    </fieldset>
    {error && <div role="alert" style={{ color: 'var(--theia-errorForeground)' }}>{error}</div>}
    {snapshot && <HexDump current={snapshot} previous={previous}/>}
  </details>;
}

function HexDump({ current, previous }: { current: MemorySnapshot; previous?: MemorySnapshot }): React.ReactElement {
  const changes = changedOffsets(previous, current);
  const marked = new Set(changes);
  const time = (sample: MemorySnapshot) => new Date(sample.captured).toLocaleTimeString();
  return <>
    <div role="status">
      ${hex(current.address)}–${hex(current.address + current.bytes.length - 1)} · Captured {time(current)}
      {current.source && <div>Label source · {current.source}</div>}
      {previous && <div>{changes ? `${changes.length} changed since ${time(previous)}` : 'Address changed. Starting a new comparison.'}</div>}
    </div>
    <pre style={{ overflow: 'auto', maxHeight: 300, lineHeight: 1.6 }}>
      {Array.from({ length: Math.ceil(current.bytes.length / 8) }, (_, row) => {
        const start = row * 8;
        return <div key={row}><strong>${hex(current.address + start)}  </strong>
          {current.bytes.slice(start, start + 8).map((byte, i) => {
            const offset = start + i;
            return <React.Fragment key={offset}>{marked.has(offset) && previous
              ? <mark title={`$${hex(current.address + offset)} · ${hex(previous.bytes[offset], 2)} → ${hex(byte, 2)}`}>{hex(byte, 2)}</mark>
              : hex(byte, 2)} </React.Fragment>;
          })}
        </div>;
      })}
    </pre>
  </>;
}
