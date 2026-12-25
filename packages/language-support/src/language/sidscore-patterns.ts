// Offsets are UTF-16 like Monaco. Mask trivia so quoted titles and comments
// cannot create references or change the brace depth of a tune.
interface Span { start: number; end: number }
interface Occurrence extends Span { name: string; scope: number }
interface Declaration extends Occurrence { block: Span; body: string; ticks?: number; calls: Occurrence[] }

interface Timing { ticks: number; exitLength: number }

function writtenTicks(body: string, lookup: (name: string) => Timing | undefined): Timing | undefined {
  // Only report nominal duration for simple, self-contained notation.
  let ticks = 0;
  let length = 0;
  for (const token of body.trim().split(/\s+/)) {
    if (/^L(1|2|4|8|16|32|64)$/.test(token)) {
      length = Number(token.slice(1));
      continue;
    }
    const call = /^(?:@(\w+)|\(\s*@(\w+)\s*\)x(\d+))$/.exec(token);
    if (call) {
      const child = lookup(call[1] ?? call[2]!);
      if (!child) return undefined;
      ticks += child.ticks * Number(call[3] ?? 1);
      if (child.exitLength) length = child.exitLength;
      continue;
    }
    if (/^(O\d+|[<>&])$/.test(token)) continue;
    const note = /^(?:[A-G][#b]?|R|X)(1|2|4|8|16|32|64)?(\.)?$/.exec(token);
    if (!note) return undefined;
    const denominator = note[1] ? Number(note[1]) : length;
    if (!denominator) return undefined;
    const base = 192 / denominator;
    ticks += base + (note[2] ? Math.floor(base / 2) : 0);
  }
  return ticks > 0 && Number.isSafeInteger(ticks) ? { ticks, exitLength: length } : undefined;
}

export function analyzeSidScorePatterns(source: string) {
  const code = source.replace(/"[^"\r\n]*(?:"|(?=\r?$))|;[^\r\n]*/gm, text => ' '.repeat(text.length))
    // Tables and effects use @ for frame durations and offsets, including @HOLD.
    .replace(/\b(?:TABLE\s+\w+\s+\w+|EFFECT\s+\w+)\s*\{[^{}]*(?:\}|$)/g, text => ' '.repeat(text.length));
  const declarations: Declaration[] = [];
  const references: Occurrence[] = [];
  const problems: (Span & { message: string })[] = [];
  const scopes: Span[] = [];
  const bodies = new Map<Declaration, string>();
  const timings = new Map<Declaration, Timing>();
  const definitions = new Map<string, Declaration>();
  const key = (item: Occurrence) => item.scope + ':' + item.name;
  let scope = 0;
  let depth = 0;
  let pattern: Declaration | undefined;
  let bodyStart = 0;
  const tokens = /\bTUNE\s+\d+\s*\{|\bPATTERN\s+([A-Za-z_]\w*)\s*\{|@\s*([A-Za-z_]\w*)|[{}]/g;
  for (const match of code.matchAll(tokens)) {
    const offset = match.index!;
    const token = match[0];
    const end = offset + token.length;
    if (match[1]) {
      const name = match[1];
      const start = offset + token.indexOf(name, 'PATTERN'.length);
      pattern = { name, scope, start, end: start + name.length, block: {start: offset, end}, body: '', calls: [] };
      if (definitions.has(key(pattern))) {
        problems.push({ start, end: pattern.end, message: 'Duplicate pattern ' + name });
      } else {
        definitions.set(key(pattern), pattern);
        declarations.push(pattern);
      }
      bodyStart = end;
      depth++;
    } else if (match[2]) {
      const ref = { name: match[2], scope, start: end - match[2].length, end };
      references.push(ref);
      pattern?.calls.push(ref);
    } else if (token.startsWith('TUNE')) {
      scope = scopes.push({ start: offset, end: source.length });
      depth++;
    } else if (token === '{') {
      depth++;
    } else {
      depth = Math.max(0, depth - 1);
      if (pattern && depth === (scope ? 1 : 0)) {
        pattern.block.end = end;
        pattern.body = source.slice(bodyStart, offset).trim();
        bodies.set(pattern, code.slice(bodyStart, offset).replace(/\(\s*@(\w+)\s*\)x(\d+)/g, '(@$1)x$2'));
        pattern = undefined;
      }
      if (scope && !depth) {
        scopes[scope - 1]!.end = offset;
        scope = 0;
      }
    }
  }

  for (const ref of references) {
    if (!definitions.has(key(ref))) problems.push({ ...ref, message: 'Undefined pattern @' + ref.name });
  }
  const visiting = new Set<Declaration>();
  const done = new Set<Declaration>();
  function visit(item: Declaration): void {
    if (done.has(item)) return;
    visiting.add(item);
    for (const ref of item.calls) {
      const target = definitions.get(key(ref));
      if (!target) continue;
      if (visiting.has(target)) problems.push({ ...ref, message: 'Recursive pattern @' + ref.name });
      else if (visiting.size >= 64) problems.push({ ...ref, message: 'Pattern nesting exceeds 64' });
      else visit(target);
    }
    const timing = writtenTicks(bodies.get(item) ?? '', name => {
      const target = definitions.get(item.scope + ':' + name);
      return target && timings.get(target);
    });
    if (timing) {
      timings.set(item, timing);
      item.ticks = timing.ticks;
    }
    visiting.delete(item);
    done.add(item);
  }
  declarations.forEach(visit);

  return {
    declarations, problems,
    completions(offset: number) {
      const prefix = /@([A-Za-z_]\w*|)$/.exec(code.slice(0, offset));
      if (!prefix) return [];
      const current = scopes.findIndex(s => s.start <= offset && offset <= s.end) + 1;
      return declarations.filter(item => item.scope === current && item.name.startsWith(prefix[1]!));
    },
    lookup(offset: number) {
      const contains = (item: Occurrence) =>
        (item.start <= offset && offset <= item.end) || (code[offset] === '@' && item.start === offset + 1);
      const item = references.find(contains) ?? declarations.find(contains);
      if (!item) return undefined;
      const definition = definitions.get(key(item));
      if (!definition) return undefined;
      return { definition, references: references.filter(ref => key(ref) === key(item)) };
    }
  };
}
