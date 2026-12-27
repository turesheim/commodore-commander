import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDefaultScreenDocument, setScreenCell, setScreenGlyphByte } from '../common/commodore-screen-format';
import { areaBetween, colorizeArea, dragArea, moveArea, ScreenHistory } from '../common/screen-editing';

const origin = { column: 0, row: 0 };
const area = areaBetween({ column: 1, row: 1 }, origin);
function fixture() {
  const document = createDefaultScreenDocument('Test', { columns: 3, rows: 3 });
  document.cells = document.cells.map((_, i) => ({ character: 1 + i, color: 15 - i }));
  return document;
}

test('reverse selection includes both endpoints and colorizes only those cells', () => {
  const screen = fixture();
  assert.deepEqual(area, { ...origin, width: 2, height: 2 });
  const result = colorizeArea(screen, area, 9);
  assert.deepEqual(result.cells.map(c => c.character), screen.cells.map(c => c.character));
  assert.deepEqual(result.cells.map(c => c.color), [9, 9, 13, 9, 9, 10, 9, 8, 7]);
  assert.equal(screen.cells[0].color, 15);
});

test('overlapping moves preserve characters and colours in both directions, clamping the entire block', () => {
  const screen = fixture();
  const target = dragArea(screen, area, origin, { column: 2, row: 2 });
  assert.deepEqual(target, { column: 1, row: 1, width: 2, height: 2 });
  const moved = moveArea(screen, area, target);
  assert.deepEqual(moved.cells.map(c => c.character), [32, 32, 3, 32, 1, 2, 7, 4, 5]);
  assert.deepEqual(moved.cells[8], screen.cells[4]);
  const back = moveArea(moved, target, origin);
  assert.deepEqual(back.cells.map(c => c.character), [1, 2, 3, 4, 5, 32, 7, 32, 32]);
  assert.deepEqual(back.cells[0], screen.cells[0]);
});

test('a move is one undo step and saving retains redo, cursor, selection and the clean state', () => {
  const history = new ScreenHistory();
  const screen = fixture();
  history.reset(screen);
  const before = { document: screen, ...origin, selection: area };
  const destination = { ...area, column: 1 };
  const moved = moveArea(screen, area, destination);
  const after = { document: moved, column: 1, row: 0, selection: destination };
  assert.equal(history.record(before, moved), true);
  assert.equal(history.dirty, true);
  history.markSaved(moved);
  assert.equal(history.dirty, false);
  const undo = history.restore(after, 'undo')!;
  assert.deepEqual(undo.document.cells, screen.cells);
  assert.deepEqual(undo.selection, area);
  assert.equal(undo.column, 0);
  assert.equal(history.dirty, true);
  assert.equal(history.canUndo, false);
  assert.equal(history.record(undo, screen), false);
  assert.equal(history.canRedo, true);
  const redo = history.restore(undo, 'redo')!;
  assert.deepEqual(redo.selection, destination);
  assert.deepEqual(redo.document.cells, moved.cells);
  assert.equal(history.dirty, false);
  history.restore(redo, 'undo');
  history.record(before, colorizeArea(screen, area, 1));
  assert.equal(history.canRedo, false);
});

test('undo restores embedded glyph edits and stops at the initial saved state', () => {
  const history = new ScreenHistory();
  const screen = fixture();
  history.reset(screen);
  const edited = setScreenGlyphByte(screen, 1, 0, 42);
  history.record({ document: screen, ...origin }, edited);
  const restored = history.restore({ document: edited, ...origin }, 'undo')!;
  assert.deepEqual(restored.document.characterSet.glyphs, screen.characterSet.glyphs);
  assert.equal(history.dirty, false);
  assert.equal(history.restore(restored, 'undo'), undefined);
});

test('linked character previews stay current across undo and asset renames', () => {
  const history = new ScreenHistory();
  const screen = fixture();
  screen.characterSet.source = 'font.charset';
  history.reset(screen);
  const edited = setScreenCell(screen, 0, 0, { character: 50 });
  history.record({ document: screen, ...origin }, edited);
  history.rewriteFonts(() => 'renamed.charset');
  edited.characterSet.source = 'renamed.charset';
  edited.characterSet.glyphs[1] = '1122334455667788';
  const restored = history.restore({ document: edited, ...origin }, 'undo')!;
  assert.equal(restored.document.characterSet.source, 'renamed.charset');
  assert.equal(restored.document.characterSet.glyphs[1], '1122334455667788');
  assert.equal(history.dirty, false);
});
