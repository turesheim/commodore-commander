import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { basicCompletions, basicLineTokens, compileC64Basic } from '../src/language/c64-basic.ts';

test('BASIC V2 links and tokens match VICE petcat -w2', () => {
  const source = '10 print "hello"\n20 fori=1to3:printi:next\n30 data print,"a:b":rem end\n40 print"{clr}hello"\n';
  const expected = Buffer.from(
    '01080f080a0099202248454c4c4f22001f0814008149b231a4333a99493a' +
    '820037081e0083205052494e542c22413a42223a8f20454e440045082800' +
    '99229348454c4c4f22000000', 'hex');
  assert.deepEqual(Buffer.from(compileC64Basic(source)), expected);
  assert.deepEqual(compileC64Basic(source.toUpperCase()), compileC64Basic(source));
});

test('UTF-8 source round trips with symbols, escapes, BOM and CRLF', () => {
  const guide = readFileSync(new URL('../../../bundled-docs/editing-user-guide.md', import.meta.url), 'utf8');
  const example = /```basic\n([\s\S]*?)```/.exec(guide)?.[1];
  assert.ok(example);
  assert.equal(example, readFileSync(new URL('../../../example-workspace/basic/greeting.bas', import.meta.url), 'utf8'));
  const source = example + '63999 ?"£↑←π{$C1}"';
  const saved = new TextEncoder().encode('\uFEFF' + source.replaceAll('\n', '\r\n'));
  const reopened = new TextDecoder('utf-8', { ignoreBOM: true }).decode(saved);
  const bytes = compileC64Basic(reopened);
  assert.deepEqual(bytes, compileC64Basic(source));
  assert.deepEqual([...bytes.slice(-13)], [255, 249, 153, 34, 92, 94, 95, 255, 193, 34, 0, 0, 0]);
});

test('editor coloring respects strings and comments', () => {
  assert.deepEqual(basicLineTokens('10 ?"REM":rem print').map(t => t.scopes),
    ['number', '', 'keyword', 'string', '', 'comment']);
});

test('invalid source fails before generating a PRG', () => {
  for (const source of ['PRINT', '10', '64000 END', '10 PRINT "🙂"', '10 REM {bad}', '10 ? "{$00}"',
    '10 END\n10 RUN', '20 END\n10 RUN', '10 REM ' + 'X'.repeat(74)]) {
    assert.throws(() => compileC64Basic(source), /Source line/);
  }
  assert.throws(() => compileC64Basic(''), /numbered/);
  assert.throws(() => compileC64Basic(Array.from({length: 600}, (_, i) =>
    i + ' REM ' + 'X'.repeat(70)).join('\n')), /memory/);
});

test('content assist covers every C64 ROM token with a usage example', () => {
  const items = basicCompletions('10 ', 3);
  assert.equal(items.length, 0xcc - 0x80);
  for (const [index, item] of items.entries()) {
    assert.equal(compileC64Basic('10 ' + item.word)[6], 0x80 + index);
    assert.ok(item.example.includes(item.word));
    const prefix = item.word.slice(0, -1).toLowerCase();
    const matches = basicCompletions('10' + prefix, 2 + prefix.length);
    assert.ok(matches.some(match => match.word === item.word && match.start === 2), item.word);
  }
});

test('BASIC content assist handles compact code, punctuation and existing suffixes', () => {
  const complete = (source: string, word: string) => {
    const caret = source.indexOf('|');
    const line = source.replace('|', '');
    const item = basicCompletions(line, caret).find(item => item.word === word);
    assert.ok(item, source);
    return line.slice(0, item.start) + item.word + line.slice(item.end);
  };
  assert.equal(complete('10IFA=1THENpri|', 'PRINT#'), '10IFA=1THENPRINT#');
  assert.equal(complete('10 PRINTch|', 'CHR$'), '10 PRINTCHR$');
  assert.equal(complete('10 print le|ft$(A$,1)', 'LEFT$'), '10 print LEFT$(A$,1)');
  assert.equal(complete('10 PRINT ta|(5)', 'TAB('), '10 PRINT TAB(5)');
  assert.equal(complete('10 DATA "A:B":go|', 'GOSUB'), '10 DATA "A:B":GOSUB');
  assert.deepEqual(basicCompletions('10 pRi', 6).map(item => item.word), ['PRINT#', 'PRINT']);
});

test('BASIC content assist skips comments, strings and DATA literals', () => {
  for (const line of ['10 REM:pri', '10 ?"pri', '10 data', '10 DATA "A:B",pri', '10 data pri']) {
    assert.deepEqual(basicCompletions(line, line.length), []);
  }
});
