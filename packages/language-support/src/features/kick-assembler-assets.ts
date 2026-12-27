import type { TextDocumentModel } from '../document/text-document-model.ts';
import { createRange, type DocumentPosition, type SourceRange } from '../location/source-location.ts';

const graphics = 'net.resheim.cc.kickass.';

export const assetMacros = [
  {
    name: 'CCBitmap', extension: '.bitmap', plugin: graphics + 'CCBitmap',
    signature: 'CCBitmap("file.bitmap" [, "all" | "bitmap" | "screen" | "colors" | "background"])',
    description: 'Emits a multicolor picture without the load address, or one selected memory block.'
  },
  {
    name: 'CCScreen', extension: '.screen', plugin: graphics + 'CCScreen',
    signature: 'CCScreen("file.screen" [, "both" | "codes" | "colors" [, colorMask]])',
    description: 'Emits screen codes followed by color RAM in row-major order. Select one block or both. The optional mask sets high bits in color bytes.'
  },
  {
    name: 'CCCharset', extension: '.charset', plugin: graphics + 'CCCharset',
    signature: 'CCCharset("file.charset" [, firstGlyph, count])',
    description: 'Emits all 256 glyphs or a range starting at a zero-based screen code. Each glyph occupies eight bytes, with no load address.'
  },
  {
    name: 'CCSprite', extension: '.sprite', plugin: graphics + 'CCSprite',
    signature: 'CCSprite("file.sprite" [, firstFrame [, count]])',
    description: 'Emits the entire sheet, one zero-based frame or a range. Each slot occupies 64 bytes. Align the first slot to a 64-byte boundary.'
  },
  {
    name: 'SIDScore', extension: '.sidscore', plugin: 'net.resheim.cc.sidscore.kickass.SIDScoreArchive',
    signature: 'SIDScore("file.sidscore", "Namespace", $3000)',
    description: 'Declares a music and effects module at a decimal or hexadecimal address. Use a unique namespace and origin, with one unconditional call per line.'
  }
];

type AssetMacro = typeof assetMacros[number];

export function assetHelp(macro: AssetMacro): string {
  return macro.description + '\n\nUse a path relative to this ASM file. Register once in the main ASM file:\n\n' +
    '.plugin "' + macro.plugin + '"';
}

// Keep offsets in the original line so Monaco can replace or link the literal alone.
function assetCall(line: string) {
  const match = /^\s*(?:[!@\w.]+:\s*)?:?(\w+)\s*\(\s*/u.exec(line);
  const macro = match && assetMacros.find(item => item.name === match[1]);
  if (!match || !macro) return undefined;
  const start = match[0].lastIndexOf(macro.name);
  return { macro, start, argument: match[0].length };
}

export function assetLiteral(line: string, lineNumber: number) {
  const call = assetCall(line);
  if (!call) return undefined;
  const match = /^"((?:\\["\\]|[^"\\])+)"\s*[,)]/u.exec(line.slice(call.argument));
  if (!match) return undefined;
  const start = call.argument + 1;
  return {
    macro: call.macro,
    path: match[1]!.replace(/\\(["\\])/gu, '$1'),
    range: createRange(lineNumber, start, lineNumber, start + match[1]!.length)
  };
}

export function assetLinks(document: TextDocumentModel) {
  const links: { path: string; range: SourceRange }[] = [];
  let inside = false;
  for (let i = 0; i < document.lineCount; i++) {
    const line = document.lineAt(i);
    const literal = !inside && assetLiteral(line, i);
    if (literal && literal.path.toLowerCase().endsWith(literal.macro.extension)) {
      links.push({ path: literal.path, range: literal.range });
    }
    inside = endsInsideAsmBlockComment(line, inside);
  }
  return links;
}

export function insideBlockComment(document: TextDocumentModel, line: number): boolean {
  let inside = false;
  for (let i = 0; i < line; i++) inside = endsInsideAsmBlockComment(document.lineAt(i), inside);
  return inside;
}

export function assetHover(document: TextDocumentModel, position: DocumentPosition) {
  const line = document.lineAt(position.line);
  const call = assetCall(line);
  const registration = /^\s*\.plugin\s+"([^"]+)"/u.exec(line);
  const macro = call?.macro ?? assetMacros.find(item => item.plugin === registration?.[1]);
  if (!macro) return undefined;
  const start = call?.start ?? line.indexOf(macro.plugin);
  const end = start + (call ? macro.name : macro.plugin).length;
  if (position.character < start || position.character >= end || insideBlockComment(document, position.line)) {
    return undefined;
  }
  return { range: createRange(position.line, start, position.line, end), macro };
}

export function assetPathContext(document: TextDocumentModel, position: DocumentPosition) {
  const line = document.lineAt(position.line);
  const call = assetCall(line);
  if (!call || line[call.argument] !== '"' || position.character <= call.argument) return undefined;
  const start = call.argument + 1;
  const literal = /^(?:\\.|[^"\\])*/u.exec(line.slice(start))![0];
  const end = start + literal.length;
  if (position.character > end || insideBlockComment(document, position.line)) return undefined;
  const prefix = line.slice(start, position.character);
  return {
    directory: prefix.slice(0, prefix.lastIndexOf('/') + 1),
    prefix, extension: call.macro.extension,
    range: createRange(position.line, start, position.line, end)
  };
}

export function endsInsideAsmBlockComment(line: string, startedInside: boolean): boolean {
  let inside = startedInside;
  let quote: '"' | "'" | undefined;
  for (let index = 0; index < line.length - 1; index += 1) {
    const pair = line.slice(index, index + 2);
    if (inside) {
      if (pair === '*/') {
        inside = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (line[index] === '\\') {
        index += 1;
      } else if (line[index] === quote) {
        quote = undefined;
      }
      continue;
    }
    if (line[index] === '"' || line[index] === "'") {
      quote = line[index] as '"' | "'";
    } else if (pair === '//') {
      break;
    } else if (pair === '/*') {
      inside = true;
      index += 1;
    }
  }
  return inside;
}
