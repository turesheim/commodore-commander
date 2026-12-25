import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeSidScorePatterns } from '../src/language/sidscore-patterns.ts';
import { createTextDocumentModel } from '../src/document/text-document-model.ts';
import { buildSidScoreOutline } from '../src/outline/sidscore-outline-model.ts';

test('SIDScore patterns resolve forward references within each tune', () => {
  const text = [
    'TITLE "PATTERN fake { @missing }"',
    'VOICE 1 lead: @echo echo (@echo)x2 ; @unknown',
    'PATTERN echo { C8 R8 }',
    'TUNE 2 {',
    '  PATTERN echo { T{ C D E } }',
    '  PATTERN answer { @echo D4 }',
    '  VOICE 1 lead: @answer',
    '}'
  ].join('\r\n');
  const index = analyzeSidScorePatterns(text);
  assert.deepEqual(index.problems, []);
  const first = index.lookup(text.indexOf('@echo') + 1)!;
  assert.equal(first.definition.ticks, 48);
  assert.equal(first.references.length, 2);
  assert.equal(index.lookup(text.indexOf('echo (')), undefined);
  const second = index.lookup(text.lastIndexOf('@echo') + 2)!;
  assert.equal(second.definition.body, 'T{ C D E }');
  assert.equal(second.definition.ticks, undefined);
  assert.equal(second.references.length, 1);
  assert.deepEqual(index.completions(text.lastIndexOf('@answer') + 1).map(d => d.name), ['echo', 'answer']);
  assert.deepEqual(index.completions(text.indexOf('@echo') + 2).map(d => d.name), ['echo']);
  assert.deepEqual(index.completions(text.indexOf('@unknown') + 1), []);
  const outline = buildSidScoreOutline(createTextDocumentModel({uri: 'file:///patterns.sidscore', text}));
  assert.deepEqual(outline.map(t => t.children.map(p => p.name)), [['echo'], ['echo', 'answer']]);
  assert.equal(outline[0]!.children[0]!.kind, 'pattern');
});

test('SIDScore pattern diagnostics identify only invalid names and cycles', () => {
  const text = 'PATTERN a { @b } PATTERN b { @a } PATTERN a { C } TUNE 2 { VOICE 1 lead: @a }';
  const { problems } = analyzeSidScorePatterns(text);
  assert.deepEqual(problems.map(p => p.message).sort(), [
    'Duplicate pattern a', 'Recursive pattern @a', 'Undefined pattern @a'
  ]);
  assert.ok(problems.every(p => text.slice(p.start, p.end) === 'a'));
  assert.equal(analyzeSidScorePatterns('EFFECT foo { @12 } TABLE wave shape { TRI @1 }').problems.length, 0);
});

test('pattern hover follows nested calls and repeats without assuming a default length', () => {
  const text = 'PATTERN answer { (@echo)x2 D4 } PATTERN echo { C8 R8 } PATTERN later { @echo D }';
  const index = analyzeSidScorePatterns(text);
  assert.equal(index.lookup(text.indexOf('answer'))?.definition.ticks, 144);
  assert.equal(index.lookup(text.indexOf('@echo'))?.definition.body, 'C8 R8');
  assert.equal(index.lookup(text.indexOf('later'))?.definition.ticks, undefined);
});

test('frame offsets are distinct from pattern calls and direct recursion is diagnosed', () => {
  const text = 'TABLE wave shape { TRI @HOLD } PATTERN loop { @loop }';
  const index = analyzeSidScorePatterns(text);
  assert.deepEqual(index.completions(text.indexOf('@HOLD') + 1), []);
  assert.deepEqual(index.problems.map(p => p.message), ['Recursive pattern @loop']);
  assert.equal(index.problems[0]?.start, text.lastIndexOf('loop'));
});

test('outline locates inline declarations and excludes bare instrument names', () => {
  const text = 'VOICE 1 lead: PATTERN C\nTUNE 2 { PATTERN echo { D4 } VOICE 1 lead: @echo }';
  const doc = createTextDocumentModel({uri: 'file:///song.sidscore', text});
  const outline = buildSidScoreOutline(doc);
  assert.deepEqual(outline[0]!.children, []);
  const entry = outline[1]!.children[0]!;
  assert.equal(doc.getText(entry.selectionRange), 'echo');
  assert.equal(doc.getText(entry.location.range), 'PATTERN echo { D4 }');
});
