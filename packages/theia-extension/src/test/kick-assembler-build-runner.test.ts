import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  bytesToCharacterSetDocument, serializeCharacterSetDocument
} from '../common/commodore-character-set-format';
import {
  bytesToSpriteSheetDocument, serializeSpriteDocument
} from '../common/commodore-sprite-format';
import { importKoala, serializeBitmap } from '../common/commodore-bitmap-format';
import type { KickAssemblerBuildProgram } from '@commodore-commander/language-support';
import {
  createDefaultScreenDocument, serializeScreenDocument, setScreenCell
} from '../common/commodore-screen-format';
import {
  createKickAssemblerProgramInvocation, getBundledKickAssemblerJarPath, runKickAssemblerProgram
} from '../node/kick-assembler-build-runner';

const program: KickAssemblerBuildProgram = {
  name: 'game',
  entryPath: path.resolve('/workspace/src/game.asm'),
  entryUri: 'file:///workspace/src/game.asm',
  dependencyPaths: [],
  dependencyUris: [],
  javaRuntime: '/opt/java',
  javaArgs: ['-Xmx512m'],
  kickAssemblerJar: '/opt/KickAss.jar',
  libraryRootPaths: [],
  outputDirectoryPath: path.resolve('/workspace/out'),
  workingDirectoryPath: path.resolve('/workspace'),
  showMemory: false,
  debug: false,
  viceSymbols: false,
  debugDump: true,
  symbolFile: false,
  assemblerArgs: [],
  generatedAssetPaths: [],
  sidScoreModules: []
};

test('missing build Java identifies the command and how to override it', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-missing-java-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const errors: string[] = [];
  const result = await runKickAssemblerProgram({
    ...program, workingDirectoryPath: root, outputDirectoryPath: root,
    javaRuntime: path.join(root, 'missing-java')
  }, { onOutput: (stream, text) => { if (stream === 'stderr') errors.push(text); } });
  assert.equal(result.succeeded, false);
  assert.match(errors.join(''), /missing-java/u);
  assert.match(errors.join(''), /commodoreCommander\.tools\.javaRuntime/u);
  assert.match(errors.join(''), /COMMODORE_COMMANDER_JAVA_RUNTIME/u);
});

test('KickAssembler builds without SIDScore modules keep the ordinary jar launch', () => {
  const invocation = createKickAssemblerProgramInvocation(program);
  assert.deepEqual(invocation.args.slice(0, 4), [
    '-Xmx512m', '-jar', '/opt/KickAss.jar', program.entryPath
  ]);
  assert.equal(invocation.cwd, program.workingDirectoryPath);
});

test('SIDScore module builds pass source, placement, and generated ASM path to the plugin', () => {
  const sourcePath = path.resolve('/workspace/music/theme.sidscore');
  const invocation = createKickAssemblerProgramInvocation({
    ...program,
    sidScoreModules: [{ sourcePath, namespace: 'Music', origin: 0x3000 }]
  });

  assert.equal(invocation.command, '/opt/java');
  assert.ok(invocation.args.includes('-Dcc.sidscore.count=1'));
  assert.ok(invocation.args.includes(`-Dcc.sidscore.0.source=${sourcePath}`));
  assert.ok(invocation.args.includes('-Dcc.sidscore.0.namespace=Music'));
  assert.ok(invocation.args.includes('-Dcc.sidscore.0.origin=12288'));
  assert.ok(invocation.args.includes(
    `-Dcc.sidscore.0.generatedAsm=${path.join(program.outputDirectoryPath, 'generated', 'sidscore', 'Music.asm')}`
  ));
  const classpathIndex = invocation.args.indexOf('-cp');
  assert.ok(classpathIndex > 0);
  assert.ok(invocation.args[classpathIndex + 1]?.includes('/opt/KickAss.jar'));
  assert.equal(invocation.args[classpathIndex + 2], 'kickass.KickAssembler');
  assert.deepEqual(invocation.args.slice(classpathIndex + 3, classpathIndex + 5), [
    program.entryPath, '-odir'
  ]);
});

test('CCPack splits long literals and encodes overlapping matches at the 130-byte limit', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-pack-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entryPath = path.join(root, 'test.asm');
  await writeFile(entryPath, [
    '.plugin "net.resheim.cc.kickass.CCPack"',
    '*=$2000',
    '.modify CCPack() {',
    '  .fill 256, i',
    '  .fill 133, $ff',
    '}'
  ].join('\n'));
  let output = '';
  const result = await runKickAssemblerProgram({
    ...program, entryPath, javaRuntime: 'java', usesGraphicsPlugin: true,
    kickAssemblerJar: getBundledKickAssemblerJarPath(),
    outputDirectoryPath: root, workingDirectoryPath: root
  }, { onOutput: (_, chunk) => { output += chunk; } });
  assert.ok(result.succeeded, output);
  const bytes = Array.from({ length: 256 }, (_, i) => i);
  assert.deepEqual([...await readFile(path.join(root, 'test.prg'))], [
    0, 32, 127, ...bytes.slice(0, 127), 127, ...bytes.slice(127, 254), 2, 254, 255,
    0xff, 1, 0x80, 1, 0
  ]);
});

test('CCScreen emits native screen bytes without SIDScore and rejects incomplete screens', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-screen-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entryPath = path.join(root, 'test.asm');
  const source = path.join(root, 'title.screen');
  const screen = setScreenCell(
    createDefaultScreenDocument('Title', { columns: 2, rows: 1 }),
    0, 0, { character: 255, color: 10 }
  );
  await writeFile(source, serializeScreenDocument(screen));
  await writeFile(entryPath, [
    '.plugin "net.resheim.cc.kickass.CCScreen"',
    '*=$2000',
    'CCScreen("title.screen")',
    'CCScreen("title.screen", "codes")',
    'CCScreen("title.screen", "colors", $80)'
  ].join('\n'));
  const build = {
    ...program, entryPath, javaRuntime: 'java', usesGraphicsPlugin: true,
    kickAssemblerJar: getBundledKickAssemblerJarPath(),
    outputDirectoryPath: root, workingDirectoryPath: root
  };
  let output = '';
  const run = () => runKickAssemblerProgram(build, {
    onOutput: (_, chunk) => { output += chunk; }
  });
  const result = await run();
  assert.equal(result.succeeded, true, output);
  assert.ok(!result.args.some(arg => arg.includes('sidscore')));
  assert.deepEqual([...await readFile(path.join(root, 'test.prg'))],
    [0, 32, 255, 32, 10, 1, 255, 32, 138, 129]);
  await writeFile(source, JSON.stringify({ ...screen, cells: [] }));
  output = '';
  assert.equal((await run()).succeeded, false);
  assert.match(output, /title\.screen.*expected 2 cells/);
});

function graphicsAssembler(root: string, entryPath: string, macro: string) {
  const build = {
    ...program, entryPath, javaRuntime: 'java', usesGraphicsPlugin: true,
    kickAssemblerJar: getBundledKickAssemblerJarPath(),
    outputDirectoryPath: root, workingDirectoryPath: root
  };
  return async (calls: string[]) => {
    await writeFile(entryPath, [
      `.plugin "net.resheim.cc.kickass.${macro}"`, '*=$2800', ...calls
    ].join('\n'));
    let output = '';
    const result = await runKickAssemblerProgram(build, {
      onOutput: (_, chunk) => { output += chunk; }
    });
    return { succeeded: result.succeeded, output };
  };
}

test('CCCharset emits a full font and glyph ranges and reports invalid inputs', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-charset-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const entryPath = path.join(root, 'font.asm');
  const source = path.join(root, 'font.charset');
  const bytes = Buffer.from(Array.from({ length: 2048 }, (_, i) => (i + (i >> 3)) & 255));
  const font = bytesToCharacterSetDocument(bytes);
  await writeFile(source, serializeCharacterSetDocument(font));
  const assemble = graphicsAssembler(root, entryPath, 'CCCharset');
  const full = 'CCCharset("font.charset")';
  const valid = await assemble([full, 'CCCharset("font.charset", $fe, 2)']);
  assert.equal(valid.succeeded, true, valid.output);
  assert.deepEqual(await readFile(path.join(root, 'font.prg')),
    Buffer.concat([Buffer.from([0, 0x28]), bytes, bytes.subarray(-16)]));
  const overflow = await assemble(['CCCharset("font.charset", 255, 2)']);
  assert.equal(overflow.succeeded, false);
  assert.match(overflow.output, /font\.charset.*glyph range/);
  font.glyphs[17] = 'Z000000000000000';
  await writeFile(source, JSON.stringify(font));
  const malformed = await assemble([full]);
  assert.equal(malformed.succeeded, false);
  assert.match(malformed.output, /font\.charset.*glyph 17/);
});

test('CCSprite emits sheets, individual slots, ranges and legacy sprite data', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-sprite-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assemble = graphicsAssembler(root, path.join(root, 'art.asm'), 'CCSprite');
  const source = path.join(root, 'ship.sprite');
  const bytes = Buffer.from(Array.from({ length: 192 }, (_, i) => i + 1));
  const sheet = bytesToSpriteSheetDocument(bytes, 'Ship', { colorMode: 'multicolor' });
  await writeFile(source, serializeSpriteDocument(sheet));
  const full = 'CCSprite("ship.sprite")';
  const result = await assemble([full, 'CCSprite("ship.sprite", 2)', 'CCSprite("ship.sprite", 1, 2)']);
  assert.equal(result.succeeded, true, result.output);
  const output = path.join(root, 'art.prg');
  assert.deepEqual(await readFile(output),
    Buffer.concat([Buffer.from([0, 0x28]), bytes, bytes.subarray(128), bytes.subarray(64)]));
  const invalid = await assemble(['CCSprite("ship.sprite", 2, 2)']);
  assert.equal(invalid.succeeded, false);
  assert.match(invalid.output, /ship\.sprite.*frame range/);
  await writeFile(source, JSON.stringify({ ...sheet, frames: undefined }));
  const legacy = await assemble([full]);
  assert.equal(legacy.succeeded, true, legacy.output);
  assert.deepEqual((await readFile(output)).subarray(2), bytes.subarray(0, 64));
  await writeFile(source, JSON.stringify({ ...sheet, frames: [{ data: 'FF' }] }));
  const malformed = await assemble([full]);
  assert.equal(malformed.succeeded, false);
  assert.match(malformed.output, /ship\.sprite.*128 hex digits for frame 0/);
});

test('CCBitmap emits exactly the four Koala payload blocks without the load address', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc-bitmap-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const assemble = graphicsAssembler(root, path.join(root, 'art.asm'), 'CCBitmap');
  const bytes = Buffer.from(Array.from({ length: 10003 }, (_, i) => i * 17));
  await writeFile(path.join(root, 'title.bitmap'), serializeBitmap(importKoala(bytes)));
  const result = await assemble(['CCBitmap("title.bitmap")',
    ...['bitmap', 'screen', 'colors', 'background'].map(part => `CCBitmap("title.bitmap", "${part}")`)]);
  assert.equal(result.succeeded, true, result.output);
  assert.deepEqual(await readFile(path.join(root, 'art.prg')),
    Buffer.concat([Buffer.from([0, 0x28]), bytes.subarray(2), bytes.subarray(2)]));
  assert.equal((await assemble(['CCBitmap("title.bitmap", "unknown")'])).succeeded, false);
});
