import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDefaultScreenDocument } from '../common/commodore-screen-format';
import { drawCells, type ScreenBrush } from '../common/screen-drawing';

const brush: ScreenBrush = { tool: 'pencil', character: 42, color: 7, mode: 'both' };
const start = { column: 0, row: 0 };
const end = { column: 3, row: 2 };

function fixture() {
  const screen = createDefaultScreenDocument('Test', { columns: 4, rows: 3 });
  screen.cells = [1, 1, 2, 1, 1, 2, 1, 1, 1, 1, 2, 1].map((character, i) => ({
    character, color: i === 4 ? 6 : 3
  }));
  return screen;
}

test('the pencil connects fast pointer samples and lines also draw in reverse', () => {
  const screen = fixture();
  const line = drawCells(screen, { ...brush, tool: 'line' }, end, start);
  assert.deepEqual(line, drawCells(screen, brush, start, end));
  assert.deepEqual(line.cells.map(c => c.character), [42, 1, 2, 1, 1, 42, 42, 1, 1, 1, 2, 42]);
  assert.equal(screen.cells[0].character, 1);
  const erased = drawCells(line, { ...brush, tool: 'eraser' }, end, start);
  assert.deepEqual(erased.cells[5], { character: 32, color: 7 });
});

test('rectangles include their edges and preserve the unpainted channel', () => {
  const screen = fixture();
  const outline = drawCells(screen, { ...brush, tool: 'outline', mode: 'color' }, end, start);
  assert.deepEqual(outline.cells.map(c => c.character), screen.cells.map(c => c.character));
  assert.deepEqual(outline.cells.map(c => c.color), [7, 7, 7, 7, 7, 3, 3, 7, 7, 7, 7, 7]);
  const solid = drawCells(screen, { ...brush, tool: 'rectangle', mode: 'character' }, start, end);
  assert.ok(solid.cells.every(cell => cell.character === 42));
  assert.deepEqual(solid.cells.map(c => c.color), screen.cells.map(c => c.color));
});

test('flood fill respects connectivity, row edges and the chosen matching mode', () => {
  const screen = fixture();
  const fill = { ...brush, tool: 'fill' } as const;
  const result = drawCells(screen, fill, start, start);
  assert.deepEqual(result.cells.map(c => c.character), [42, 42, 2, 1, 1, 2, 1, 1, 1, 1, 2, 1]);
  const chars = drawCells(screen, { ...fill, mode: 'character' }, start, start);
  assert.deepEqual(chars.cells.map(c => c.character), [42, 42, 2, 1, 42, 2, 1, 1, 42, 42, 2, 1]);
  assert.equal(chars.cells[4].color, 6);
  assert.equal(drawCells(result, fill, start, end), result);
});

test('replace reaches disconnected matches, with character and color filters', () => {
  const screen = fixture();
  const replace = { ...brush, tool: 'replace' } as const;
  const both = drawCells(screen, replace, start, start);
  assert.equal(both.cells[11].character, 42);
  assert.equal(both.cells[4].character, 1);
  const colors = drawCells(screen, { ...replace, mode: 'color' }, start, start);
  assert.deepEqual(colors.cells[2], { character: 2, color: 7 });
  assert.deepEqual(colors.cells[4], screen.cells[4]);
});

test('a full 160 by 100 screen can be flood filled without recursion', () => {
  const screen = createDefaultScreenDocument('Large', { columns: 160, rows: 100 });
  const filled = drawCells(screen, { ...brush, tool: 'fill' }, start, start);
  assert.equal(filled.cells.length, 16000);
  assert.ok(filled.cells.every(cell => cell.character === 42 && cell.color === 7));
});
