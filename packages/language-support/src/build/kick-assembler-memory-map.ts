export interface MemoryBlock {
  name: string;
  start: number;
  end: number;
}

export interface MemorySegment {
  name: string;
  blocks: MemoryBlock[];
  covered: number;
  gaps: MemoryBlock[];
}

// Kick Assembler prints inclusive endpoints, including inverted ranges for
// empty labels. Keep segments separate as they can target the same addresses.
export function parseKickAssemblerMemoryMap(output: string): MemorySegment[] {
  const segments: MemorySegment[] = [];
  let segment: MemorySegment | undefined;
  let inMap = false;
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === 'Memory Map') {
      inMap = true;
      segment = undefined;
      continue;
    }
    if (!inMap || !line || /^-+$/.test(line)) continue;
    const header = /^(.+)-segment:$/.exec(line);
    if (header) {
      segment = { name: header[1]!, blocks: [], covered: 0, gaps: [] };
      segments.push(segment);
      continue;
    }
    const range = /^\$([\da-f]{1,4})-\$([\da-f]{1,4})(?:\s+(.*))?$/i.exec(line);
    if (!segment || !range) {
      inMap = false;
      continue;
    }
    const start = parseInt(range[1]!, 16);
    const end = parseInt(range[2]!, 16);
    if (end >= start) segment.blocks.push({ name: range[3] || 'Unnamed', start, end });
  }
  for (const item of segments) {
    item.blocks.sort((a, b) => a.start - b.start);
    let next = item.blocks[0]?.start ?? 0;
    for (const { start, end } of item.blocks) {
      if (start > next) item.gaps.push({ name: 'Gap', start: next, end: start - 1 });
      item.covered += Math.max(0, end + 1 - Math.max(start, next));
      next = Math.max(next, end + 1);
    }
  }
  return segments.filter(item => item.blocks.length > 0);
}
