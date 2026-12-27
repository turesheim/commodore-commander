import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseKickAssemblerMemoryMap } from '../src/build/kick-assembler-memory-map.ts';

test('map preserves inclusive bounds and labels and skips empty blocks', () => {
  const maps = parseKickAssemblerMemoryMap([
    'Memory Map', '----------', 'Default-segment:', '  $0801-$0800 Basic Upstart',
    '  $0801-$080d Basic', '  $0900-$10d2 Level Data - Intro', '',
    'Graphics-segment:', '  $FFFF-$FFFF', 'Writing symbols', '$1000-$1001 ignored'
  ].join('\r\n'));
  assert.equal(maps.length, 2);
  assert.equal(maps[0]?.covered, 13 + 2003);
  assert.equal(maps[0]?.blocks[1]?.name, 'Level Data - Intro');
  assert.deepEqual(maps[0]?.gaps, [{ name: 'Gap', start: 0x80e, end: 0x8ff }]);
  assert.equal(maps[1]?.covered, 1);
});

test('overlapping and out of order blocks count each address once', () => {
  const [map] = parseKickAssemblerMemoryMap('Memory Map\nDefault-segment:\n$01-$10 A\n$00-$0f B\n$02-$03 C');
  assert.ok(map);
  assert.equal(map.covered, 17);
  assert.deepEqual(map.gaps, []);
});

test('no map from console chatter or empty segments', () => {
  assert.deepEqual(parseKickAssemblerMemoryMap('Default-segment:\n$0000-$FFFF'), []);
  assert.deepEqual(parseKickAssemblerMemoryMap('Memory Map\nDefault-segment:\n$0801-$0800'), []);
});
