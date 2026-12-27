import assert from 'node:assert/strict';
import { test } from 'node:test';
import URI from '@theia/core/lib/common/uri';
import { applyEdits } from 'jsonc-parser';
import { assetPathEdits } from '@commodore-commander/language-support/runtime';
import { assetPathRewriter } from '../browser/asset-move';

const root = new URI('file:///workspace');
function rename(text: string, file: string, from: string, to: string) {
  const kind = file.endsWith('.screen') ? 'screen' : file.endsWith('tasks.json') ? 'tasks' : 'assembly';
  const rewrite = assetPathRewriter(root.resolve(file), root.resolve(from), root.resolve(to),
    kind === 'tasks' ? root : undefined);
  return applyEdits(text, assetPathEdits(kind, text, rewrite));
}

test('rename only matching macro paths, including labels and repeated calls', () => {
  for (const [macro, ext] of [['CCScreen', 'screen'], ['CCSprite', 'sprite'], ['CCCharset', 'charset'],
    ['CCBitmap', 'bitmap'], ['SIDScore', 'sidscore']]) {
    const call = macro + '("../art/a.' + ext + '", 1)';
    const other = ['// ' + call, '/*', call, '*/', call.replace('../art/', '../other/'),
      '.text "../art/a.' + ext + '"', macro + '("../art/a.' + ext + '" + suffix)'].join('\r\n');
    const result = rename('label: :' + call + '\r\n  ' + call + '\r\n' + other,
      'code/main.asm', 'art/a.' + ext, 'art/A B.' + ext);
    const updated = call.replace('a.', 'A B.');
    assert.equal(result, 'label: :' + updated + '\r\n  ' + updated + '\r\n' + other);
  }
});

test('rebase linked fonts when moving either file and retain links inside a moved folder', () => {
  const screen = '{"characterSet":{"source":"./a.charset"},"name":"./a.charset"}';
  assert.equal(rename(screen, 'art/a.screen', 'art/a.charset', 'fonts/b.charset'),
    screen.replace('./a.charset', '../fonts/b.charset'));
  assert.equal(rename(screen, 'ui/a.screen', 'art/a.screen', 'ui/a.screen'),
    screen.replace('./a.charset', '../art/a.charset'));
  assert.equal(rename(screen, 'ui/a.screen', 'art', 'ui'), screen);
  assert.equal(rename('CCScreen("art/a.screen")', 'main.asm', 'art', 'ui'), 'CCScreen("ui/a.screen")');
  assert.equal(rename('CCScreen("art2/a.screen")', 'main.asm', 'art', 'ui'), 'CCScreen("art2/a.screen")');
});

test('only rewrite Commander generated assets relative to workspace root in JSONC', () => {
  const tasks = '{"tasks":[// art\n{"type":"commodore-kickassembler-build","generatedAssets":["art","art/a.bitmap",]},' +
    '{"type":"other","generatedAssets":["art"]}]}';
  assert.equal(rename(tasks, '.theia/tasks.json', 'art', 'assets'),
    tasks.replace('"art","art/a.bitmap"', '"assets","assets/a.bitmap"'));
});
