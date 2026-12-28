import {
  COMMODORE_SCREEN_MAX_COLUMNS, COMMODORE_SCREEN_MAX_ROWS,
  type CommodoreScreenCell, type CommodoreScreenDocument as Screen, parseScreenDocument, screenFileData
} from './commodore-screen-format';

export interface CellPosition {
  column: number;
  row: number;
}

export interface ScreenArea extends CellPosition {
  width: number;
  height: number;
}

interface ScreenBlock {
  width: number;
  height: number;
  cells: CommodoreScreenCell[];
}

export interface ScreenSelection extends ScreenArea {
  // Only pasted selections restore the cells underneath when moved.
  underlay?: ScreenBlock;
}

export function areaBetween(a: CellPosition, b: CellPosition): ScreenArea {
  return {
    column: Math.min(a.column, b.column), row: Math.min(a.row, b.row),
    width: Math.abs(a.column - b.column) + 1, height: Math.abs(a.row - b.row) + 1
  };
}

export function containsCell(area: ScreenArea, cell: CellPosition): boolean {
  return cell.column >= area.column && cell.column < area.column + area.width &&
    cell.row >= area.row && cell.row < area.row + area.height;
}

export function dragArea(screen: Screen, area: ScreenArea, start: CellPosition, end: CellPosition): ScreenArea {
  return {
    ...area,
    column: Math.max(0, Math.min(screen.geometry.columns - area.width, area.column + end.column - start.column)),
    row: Math.max(0, Math.min(screen.geometry.rows - area.height, area.row + end.row - start.row))
  };
}

export function colorizeArea(screen: Screen, area: ScreenArea, color: number): Screen {
  const cells = screen.cells.slice();
  for (let y = 0; y < area.height; y++) {
    const offset = (area.row + y) * screen.geometry.columns + area.column;
    for (let x = 0; x < area.width; x++) {
      cells[offset + x] = { ...cells[offset + x], color: color & 15 };
    }
  }
  return { ...screen, cells };
}

function copyArea(screen: Screen, area: ScreenArea): ScreenBlock {
  const cells: CommodoreScreenCell[] = [];
  for (let y = 0; y < area.height; y++) {
    const start = (area.row + y) * screen.geometry.columns + area.column;
    cells.push(...screen.cells.slice(start, start + area.width));
  }
  return { width: area.width, height: area.height, cells };
}

const clipboardFormat = 'commodore-commander.screen-selection';

export function serializeSelection(screen: Screen, area: ScreenArea): string {
  return JSON.stringify({ format: clipboardFormat, ...copyArea(screen, area) });
}

export function parseSelection(text: string): ScreenBlock | undefined {
  // Bound parsing of external clipboard data even for the largest supported screen.
  if (text.length > 100 + 32 * COMMODORE_SCREEN_MAX_COLUMNS * COMMODORE_SCREEN_MAX_ROWS) return undefined;
  try {
    const { format, width, height, cells } = JSON.parse(text);
    if (format !== clipboardFormat ||
        !Number.isInteger(width) || width < 1 || width > COMMODORE_SCREEN_MAX_COLUMNS ||
        !Number.isInteger(height) || height < 1 || height > COMMODORE_SCREEN_MAX_ROWS ||
        !Array.isArray(cells) || cells.length !== width * height ||
        !cells.every(cell => cell && Number.isInteger(cell.character) && cell.character >= 0 && cell.character <= 255 &&
          Number.isInteger(cell.color) && cell.color >= 0 && cell.color <= 15)) return undefined;
    return { width, height, cells: cells.map(({ character, color }) => ({ character, color })) };
  } catch {
    return undefined;
  }
}

function writeBlock(screen: Screen, position: CellPosition, block: ScreenBlock): Screen {
  const cells = screen.cells.slice();
  for (let y = 0; y < block.height; y++) {
    const start = (position.row + y) * screen.geometry.columns + position.column;
    for (let x = 0; x < block.width; x++) cells[start + x] = block.cells[y * block.width + x];
  }
  return { ...screen, cells };
}

interface AreaEdit {
  document: Screen;
  selection: ScreenSelection;
}

export function pasteArea(screen: Screen, block: ScreenBlock, target: CellPosition): AreaEdit | undefined {
  if (block.width > screen.geometry.columns || block.height > screen.geometry.rows) return undefined;
  const origin = { column: 0, row: 0, width: block.width, height: block.height };
  const area = dragArea(screen, origin, origin, target);
  return {
    document: writeBlock(screen, area, block),
    selection: { ...area, underlay: copyArea(screen, area) }
  };
}

export function moveArea(screen: Screen, area: ScreenSelection, target: CellPosition): AreaEdit {
  // Lift the whole rectangle before writing, even for overlapping moves.
  const block = copyArea(screen, area);
  if (area.underlay) {
    return pasteArea(writeBlock(screen, area, area.underlay), block, target)!;
  }
  const destination = dragArea(screen, area, area, target);
  const cleared = writeBlock(screen, area, {
    ...block, cells: block.cells.map(cell => ({ ...cell, character: 32 }))
  });
  return { document: writeBlock(cleared, destination, block), selection: destination };
}

export interface ScreenEditState extends CellPosition {
  document: Screen;
  selection?: ScreenSelection;
}

interface Snapshot extends CellPosition {
  content: string;
  selection?: ScreenSelection;
}

// Store just the file contents. Linked font previews change outside the editor.
const contentOf = (screen: Screen) => JSON.stringify(screenFileData(screen));

export class ScreenHistory {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private saved = '';
  private current = '';

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  get dirty(): boolean { return this.current !== this.saved; }

  reset(screen: Screen): void {
    this.past = [];
    this.future = [];
    this.current = this.saved = contentOf(screen);
  }

  markSaved(screen: Screen): void {
    this.saved = contentOf(screen);
  }

  record(before: ScreenEditState, next: Screen): boolean {
    const content = contentOf(next);
    if (this.current === content) return false;
    this.past.push(this.snapshot(before));
    this.future = [];
    this.current = content;
    // Keep up to 100 edits, with a smaller window for large custom screens.
    while (this.past.length > 100 || (this.past.length > 1 &&
      this.past.reduce((size, item) => size + item.content.length, 0) > 4_000_000)) {
      this.past.shift();
    }
    return true;
  }

  private snapshot({ column, row, selection }: ScreenEditState): Snapshot {
    return { column, row, selection, content: this.current };
  }

  restore(state: ScreenEditState, direction: 'undo' | 'redo'): ScreenEditState | undefined {
    const [from, to] = direction === 'undo' ? [this.past, this.future] : [this.future, this.past];
    const entry = from.pop();
    if (!entry) return undefined;
    to.push(this.snapshot(state));
    this.current = entry.content;
    const document = parseScreenDocument(entry.content);
    if (document.characterSet.source && document.characterSet.source === state.document.characterSet.source) {
      document.characterSet = state.document.characterSet;
    }
    return { document, column: entry.column, row: entry.row, selection: entry.selection };
  }

  // A workspace move must not be undone by a subsequent canvas edit.
  rewriteFonts(rewrite: (source: string) => string | undefined): void {
    const update = (content: string) => {
      if (!content) return content;
      const data = JSON.parse(content);
      const source = data.characterSet.source;
      const next = source && rewrite(source);
      if (!next) return content;
      data.characterSet.source = next;
      return JSON.stringify(data);
    };
    this.current = update(this.current);
    this.saved = update(this.saved);
    for (const entry of [...this.past, ...this.future]) entry.content = update(entry.content);
  }
}
