import type { KickAssemblerDebugInfo } from '@commodore-commander/debug-adapter';

interface ResolvedAddress {
  address: number;
  source?: string;
}

export interface MemorySnapshot extends ResolvedAddress {
  bytes: readonly number[];
  captured: number;
}

export function hex(value: number, width = 4): string {
  return value.toString(16).toUpperCase().padStart(width, '0');
}

export function resolveMemoryAddress(input: string, debug?: KickAssemblerDebugInfo): ResolvedAddress {
  const text = input.trim();
  if (/^(?:\$|0x)[\da-f]{1,4}$/i.test(text)) return { address: parseInt(text.replace(/^\$/, ''), 16) };
  if (/^\d+$/.test(text) && Number(text) <= 65535) return { address: Number(text) };
  if (!text || /^[\d$+-]/.test(text)) throw new Error('Enter $0000–$FFFF, a decimal address or a build label.');
  if (!debug) throw new Error('Choose the .dbg file from the build running on the device to resolve a label.');
  const matches = debug.labels.filter(label => label.name === text);
  if (!matches.length) throw new Error(`Label “${text}” was not found. Check spelling, case and the selected build.`);
  if (matches.length > 1) {
    const addresses = matches.slice(0, 6).map(label => `${label.segment} $${hex(label.address)}`);
    throw new Error(`Ambiguous label “${text}” (${addresses.join(', ')}). Enter an address instead.`);
  }
  const label = matches[0];
  const file = debug.sources.find(entry => entry.index === label.fileIndex);
  return { address: label.address, source: file ? `${file.path}:${label.startLine}` : label.segment };
}

// An address can move after rebuilding the selected program.
export function changedOffsets(previous: MemorySnapshot | undefined, current: MemorySnapshot): number[] | undefined {
  if (!previous || previous.address !== current.address || previous.bytes.length !== current.bytes.length) return undefined;
  const changed: number[] = [];
  current.bytes.forEach((byte, index) => {
    if (byte !== previous.bytes[index]) changed.push(index);
  });
  return changed;
}
