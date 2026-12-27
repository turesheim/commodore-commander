import type { CommodoreScreenCell, CommodoreScreenDocument } from './commodore-screen-format';
import { areaBetween, type CellPosition } from './screen-editing';

export type DrawingTool = 'pencil' | 'eraser' | 'line' | 'outline' | 'rectangle' | 'fill' | 'replace';
export type PaintMode = 'both' | 'character' | 'color';

export interface ScreenBrush extends CommodoreScreenCell {
  tool: DrawingTool;
  mode: PaintMode;
}

/** Render a gesture into a new cell array. The caller commits only the final preview. */
export function drawCells(
  screen: CommodoreScreenDocument, brush: ScreenBrush, start: CellPosition, end: CellPosition
): CommodoreScreenDocument {
  const { columns, rows } = screen.geometry;
  const { tool, mode, character, color } = brush;
  const cells = screen.cells.slice();
  const origin = start.row * columns + start.column;
  const sample = cells[origin];
  const matches = (cell: CommodoreScreenCell) =>
    (mode === 'color' || cell.character === sample.character) &&
    (mode === 'character' || cell.color === sample.color);
  function stamp(index: number): void {
    const old = cells[index];
    cells[index] = {
      character: tool === 'eraser' ? 32 : mode === 'color' ? old.character : character,
      color: tool === 'eraser' || mode === 'character' ? old.color : color
    };
  }

  if (tool === 'replace') {
    cells.forEach((cell, index) => { if (matches(cell)) stamp(index); });
  } else if (tool === 'fill') {
    // Once painted a cell no longer matches. Avoid re-visiting a no-op fill.
    stamp(origin);
    if (matches(cells[origin])) return screen;
    const pending = [origin];
    function visit(index: number): void {
      if (matches(cells[index])) {
        stamp(index);
        pending.push(index);
      }
    }
    while (pending.length) {
      const index = pending.pop()!;
      if (index % columns > 0) visit(index - 1);
      if (index % columns < columns - 1) visit(index + 1);
      if (index >= columns) visit(index - columns);
      if (index < (rows - 1) * columns) visit(index + columns);
    }
  } else if (tool === 'outline' || tool === 'rectangle') {
    const area = areaBetween(start, end);
    for (let y = 0; y < area.height; y++) {
      for (let x = 0; x < area.width; x++) {
        if (tool === 'rectangle' || !x || !y || x === area.width - 1 || y === area.height - 1) {
          stamp((area.row + y) * columns + area.column + x);
        }
      }
    }
  } else {
    // Interpolate fast pointer movements with the same cell line used by the line tool.
    const dx = end.column - start.column;
    const dy = end.row - start.row;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    for (let i = 0; i <= steps; i++) {
      const column = Math.round(start.column + dx * i / steps);
      const row = Math.round(start.row + dy * i / steps);
      stamp(row * columns + column);
    }
  }
  return { ...screen, cells };
}
