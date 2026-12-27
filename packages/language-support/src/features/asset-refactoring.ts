import { findNodeAtLocation, parseTree, type Node } from 'jsonc-parser';
import { TextDocumentModel } from '../document/text-document-model.ts';
import { assetLinks } from './kick-assembler-assets.ts';

export interface AssetPathEdit {
  offset: number;
  length: number;
  content: string;
}

/** Replace only path literals, keeping comments, formatting and macro arguments intact. */
export function assetPathEdits(
  kind: 'assembly' | 'screen' | 'tasks',
  text: string,
  rewrite: (path: string) => string | undefined
): AssetPathEdit[] {
  const edits: AssetPathEdit[] = [];
  function add(path: string, offset: number, length: number): void {
    const next = rewrite(path);
    if (next && next !== path) {
      edits.push({ offset, length, content: JSON.stringify(next).slice(1, -1) });
    }
  }
  if (kind === 'assembly') {
    const document = new TextDocumentModel({ uri: '', text });
    for (const { path, range } of assetLinks(document)) {
      const start = document.offsetAt(range.start);
      add(path, start, document.offsetAt(range.end) - start);
    }
    return edits;
  }

  const root = parseTree(text, [], { allowTrailingComma: true });
  if (!root) return edits;
  function literal(node?: Node): void {
    if (node?.type === 'string') add(node.value, node.offset + 1, node.length - 2);
  }
  if (kind === 'screen') {
    literal(findNodeAtLocation(root, ['characterSet', 'source']));
  } else {
    for (const task of findNodeAtLocation(root, ['tasks'])?.children ?? []) {
      if (findNodeAtLocation(task, ['type'])?.value !== 'commodore-kickassembler-build') continue;
      for (const item of findNodeAtLocation(task, ['generatedAssets'])?.children ?? []) literal(item);
    }
  }
  return edits;
}
