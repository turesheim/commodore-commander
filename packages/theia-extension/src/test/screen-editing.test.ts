import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDefaultScreenDocument, setScreenCell, setScreenGlyphByte } from '../common/commodore-screen-format';
import { areaBetween, colorizeArea, dragArea, moveArea, parseSelection, pasteArea, serializeSelection, ScreenHistory } from '../common/screen-editing';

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
  const moved = moveArea(screen, area, target).document;
  assert.deepEqual(moved.cells.map(c => c.character), [32, 32, 3, 32, 1, 2, 7, 4, 5]);
  assert.deepEqual(moved.cells[8], screen.cells[4]);
  const back = moveArea(moved, target, origin).document;
  assert.deepEqual(back.cells.map(c => c.character), [1, 2, 3, 4, 5, 32, 7, 32, 32]);
  assert.deepEqual(back.cells[0], screen.cells[0]);
});

test('a move is one undo step and saving retains redo, cursor, selection and the clean state', () => {
  const history = new ScreenHistory();
  const screen = fixture();
  history.reset(screen);
  const before = { document: screen, ...origin, selection: area };
  const destination = { ...area, column: 1 };
  const moved = moveArea(screen, area, destination).document;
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

test('paste in place and drag duplicates the selection, including coloured spaces', () => {
  const screen = fixture();
  screen.cells[0] = { character: 32, color: 7 };
  const block = parseSelection(serializeSelection(screen, area))!;
  const pasted = pasteArea(screen, block, origin)!;
  const moved = moveArea(pasted.document, pasted.selection, { column: 2, row: 2 });
  assert.deepEqual(moved.document.cells.map(c => c.character), [32, 2, 3, 4, 32, 2, 7, 4, 5]);
  assert.deepEqual(moved.document.cells[4], screen.cells[0]);
  assert.deepEqual(moved.document.cells[1], screen.cells[1]);
  const movedAgain = moveArea(moved.document, moved.selection, { column: 0, row: 1 });
  assert.deepEqual(movedAgain.document.cells[5], screen.cells[5]);
  assert.deepEqual(movedAgain.document.cells[8], screen.cells[8]);
  assert.deepEqual(movedAgain.document.cells[3], screen.cells[0]);
  const back = moveArea(movedAgain.document, movedAgain.selection, origin);
  assert.deepEqual(back.document.cells, screen.cells);
});

test('undo and redo retain the background of a pasted block on another screen', () => {
  const history = new ScreenHistory();
  const source = fixture();
  const document = createDefaultScreenDocument('Other', { columns: 5, rows: 3 });
  history.reset(document);
  const block = parseSelection(serializeSelection(source, area))!;
  const pasted = pasteArea(document, block, { column: 4, row: 2 })!;
  assert.equal(pasted.selection.column, 3);
  assert.equal(pasted.selection.row, 1);
  assert.equal(history.record({ document, ...origin }, pasted.document), true);
  const undo = history.restore({ ...pasted, column: 3, row: 1 }, 'undo')!;
  assert.deepEqual(undo.document.cells, document.cells);
  const redo = history.restore(undo, 'redo')!;
  const moved = moveArea(redo.document, redo.selection!, origin);
  assert.deepEqual(moved.document.cells[0], source.cells[0]);
  assert.deepEqual(moved.document.cells[8], document.cells[8]);
  assert.equal(pasteArea(createDefaultScreenDocument('Tiny', { columns: 1, rows: 1 }), block, origin), undefined);
});

test('clipboard rejects unrelated text, invalid dimensions, partial blocks and invalid cell values', () => {
  const data = JSON.parse(serializeSelection(fixture(), area));
  for (const text of ['hello', 'null', '{}', '{"format":', ...[
    { format: 'other' }, { width: 1.5 }, { height: -1 }, { cells: [] },
    { cells: [null, ...data.cells.slice(1)] },
    { cells: data.cells.map(() => ({ character: 256, color: 0 })) },
    { cells: data.cells.map(() => ({ character: 0, color: 16 })) }
  ].map(patch => JSON.stringify({ ...data, ...patch }))]) {
    assert.equal(parseSelection(text), undefined);
  }
});
