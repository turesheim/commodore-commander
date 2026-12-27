import { type CommodoreScreenDocument as Screen, parseScreenDocument, screenFileData } from './commodore-screen-format';

export interface CellPosition {
  column: number;
  row: number;
}

export interface ScreenArea extends CellPosition {
  width: number;
  height: number;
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

export function moveArea(screen: Screen, area: ScreenArea, target: CellPosition): Screen {
  const cells = screen.cells.slice();
  const stride = screen.geometry.columns;
  const destination = dragArea(screen, area, area, target);
  // Always read from the original, including when the two rectangles overlap.
  for (let y = 0; y < area.height; y++) {
    for (let x = 0; x < area.width; x++) {
      const from = (area.row + y) * stride + area.column + x;
      const to = (destination.row + y) * stride + destination.column + x;
      if (!containsCell(destination, { row: area.row + y, column: area.column + x })) {
        cells[from] = { ...screen.cells[from], character: 32 };
      }
      cells[to] = screen.cells[from];
    }
  }
  return { ...screen, cells };
}

export interface ScreenEditState extends CellPosition {
  document: Screen;
  selection?: ScreenArea;
}

interface Snapshot extends CellPosition {
  content: string;
  selection?: ScreenArea;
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
