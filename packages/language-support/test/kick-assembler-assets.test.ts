import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assetHelp, assetHover, assetLinks, assetPathContext, createTextDocumentModel,
  provideKickAssemblerCompletions
} from '../src/index.ts';

const assets = [
  ['CCBitmap', 'bitmap', 'net.resheim.cc.kickass.CCBitmap'],
  ['CCSprite', 'sprite', 'net.resheim.cc.kickass.CCSprite'],
  ['CCScreen', 'screen', 'net.resheim.cc.kickass.CCScreen'],
  ['CCCharset', 'charset', 'net.resheim.cc.kickass.CCCharset'],
  ['SIDScore', 'sidscore', 'net.resheim.cc.sidscore.kickass.SIDScoreArchive']
] as const;

function atCursor(text: string) {
  const document = createTextDocumentModel({ uri: 'file:///game/lib/art.asm', text: text.replace('|', '') });
  const cursor = document.positionAt(text.indexOf('|'));
  return { document, cursor };
}

for (const [name, extension, plugin] of assets) {
  test(`${name} offers a snippet, registration and hover documentation`, () => {
    const { document, cursor } = atCursor('  ' + name.slice(0, -1) + '|');
    const item = provideKickAssemblerCompletions(document, cursor).find(entry => entry.label === name);
    assert.ok(item?.snippet && item.suggestNext);
    assert.ok(item.insertText.startsWith(name + '("$1"'));
    assert.ok(item.documentation?.includes(plugin));
    const registration = atCursor('.plugin "net.resheim.cc.|"');
    const classes = provideKickAssemblerCompletions(registration.document, registration.cursor);
    assert.ok(classes.some(entry => entry.insertText === plugin));
    const call = atCursor('  ' + name + '|("art.' + extension + '")');
    const hover = assetHover(call.document, { ...call.cursor, character: 3 });
    assert.ok(hover);
    assert.equal(call.document.getText(hover.range), name);
    assert.ok(assetHelp(hover.macro).includes(plugin));
    assert.equal(provideKickAssemblerCompletions(call.document, call.cursor)
      .find(entry => entry.label === name)?.insertText, name);
  });

  test(`${name} completes only matching assets and links the entire relative filename`, () => {
    const extra = name === 'SIDScore' ? ', "Music", $3000' : '';
    const { document, cursor } = atCursor(`  ${name}( "../my files/p|ic.${extension}"${extra})`);
    const context = assetPathContext(document, cursor);
    assert.equal(context?.directory, '../my files/');
    const items = provideKickAssemblerCompletions(document, cursor, {
      includePathCandidates: [
        { path: '../my files/props', isDirectory: true },
        ...assets.map(([, ext]) => ({ path: '../my files/pic.' + ext }))
      ]
    });
    const target = '../my files/pic.' + extension;
    assert.deepEqual(items.map(item => item.insertText), ['../my files/props/', target]);
    assert.equal(document.getText(items[1]!.range), target);
    const [link] = assetLinks(document);
    assert.equal(link?.path, target);
    assert.equal(document.getText(link!.range), target);
  });
}

test('asset navigation ignores comments, computed paths and secondary arguments', () => {
  const { document, cursor } = atCursor([
    '// CCSprite("unused.sprite")',
    '/*', '  CCS|creen("unused.screen")', '*/',
    'CCCharset("computed.charset" + suffix)',
    'SIDScore("theme.sidscore", "Music", $3000)',
    '  :CCSprite("item.sprite", 2)'
  ].join('\n'));
  assert.equal(assetHover(document, cursor), undefined);
  assert.ok(!provideKickAssemblerCompletions(document, cursor).some(item => item.kind === 'asset-macro'));
  assert.deepEqual(assetLinks(document).map(link => link.path), ['theme.sidscore', 'item.sprite']);
  const arg = atCursor('CCScreen("title.screen", "co|")');
  assert.equal(assetPathContext(arg.document, arg.cursor), undefined);
});
