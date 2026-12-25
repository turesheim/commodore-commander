// BASIC V2 ROM token numbers run from $80 (END) through $CB (GO).
// The order matters for PRINT#, INPUT#, GOTO and embedded keywords.
const keywords = [
  'END', 'FOR', 'NEXT', 'DATA', 'INPUT#', 'INPUT', 'DIM', 'READ',
  'LET', 'GOTO', 'RUN', 'IF', 'RESTORE', 'GOSUB', 'RETURN', 'REM',
  'STOP', 'ON', 'WAIT', 'LOAD', 'SAVE', 'VERIFY', 'DEF', 'POKE',
  'PRINT#', 'PRINT', 'CONT', 'LIST', 'CLR', 'CMD', 'SYS', 'OPEN',
  'CLOSE', 'GET', 'NEW', 'TAB(', 'TO', 'FN', 'SPC(', 'THEN',
  'NOT', 'STEP', '+', '-', '*', '/', '^', 'AND', 'OR',
  '>', '=', '<', 'SGN', 'INT', 'ABS', 'USR', 'FRE',
  'POS', 'SQR', 'RND', 'LOG', 'EXP', 'COS', 'SIN', 'TAN',
  'ATN', 'PEEK', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$', 'LEFT$',
  'RIGHT$', 'MID$', 'GO'
] as const;

const controls = new Map(Object.entries({
  CLR: 147, HOME: 19, DOWN: 17, UP: 145, LEFT: 157, RIGHT: 29,
  'RVS-ON': 18, 'RVS-OFF': 146, WHITE: 5, BLACK: 144, RED: 28,
  GREEN: 30, BLUE: 31, YELLOW: 158
}));

export interface BasicToken {
  startIndex: number;
  scopes: string;
}

interface Part extends BasicToken {
  text: string;
  code?: number;
}

// The C64 recognizes keywords even without spaces. DATA is literal up to
// the next unquoted colon, and REM consumes the rest of the physical line.
function* scan(line: string): Generator<Part> {
  const upper = line.replaceAll('↑', '^').replace(/[a-z]/g, c => c.toUpperCase());
  let data = false;
  for (let i = 0; i < line.length;) {
    const startIndex = i;
    const c = line[i]!;
    let scopes = '';
    let code: number | undefined;
    if (c === '"') {
      const end = line.indexOf('"', i + 1);
      i = end < 0 ? line.length : end + 1;
      scopes = 'string';
    } else if (c === ':') {
      data = false;
      i++;
    } else if (data) {
      while (i < line.length && line[i] !== ':' && line[i] !== '"') i++;
      scopes = 'string';
    } else if (/[0-9]/.test(c)) {
      while (i < line.length && /[0-9]/.test(line[i]!)) i++;
      scopes = 'number';
    } else {
      const index = keywords.findIndex(word => upper.startsWith(word, i));
      const word = keywords[index];
      if (word === 'REM') {
        i = line.length;
        scopes = 'comment';
        code = 0x8f;
      } else if (word || c === '?') {
        code = word ? 0x80 + index : 0x99;
        i += word?.length ?? 1;
        scopes = 'keyword';
        data = word === 'DATA';
      } else {
        i++;
      }
    }
    yield { startIndex, scopes, text: line.slice(startIndex, i), ...(code === undefined ? {} : { code }) };
  }
}

export function basicLineTokens(line: string): BasicToken[] {
  return Array.from(scan(line), ({ startIndex, scopes }) => ({ startIndex, scopes }));
}

type Keyword = typeof keywords[number];

// Keep examples separate from the ROM order, but require one for every token.
const examples: Record<Keyword, string> = {
  END: 'END', FOR: 'FOR I=1 TO 10 STEP 2', NEXT: 'NEXT I', DATA: 'DATA 1,2,3',
  'INPUT#': 'INPUT#1,A$', INPUT: 'INPUT "NAME";N$', DIM: 'DIM A(10)', READ: 'READ A,B',
  LET: 'LET X=1', GOTO: 'GOTO 100', RUN: 'RUN 100', IF: 'IF A=1 THEN 100',
  RESTORE: 'RESTORE', GOSUB: 'GOSUB 100', RETURN: 'RETURN', REM: 'REM COMMENT',
  STOP: 'STOP', ON: 'ON X GOTO 100,200', WAIT: 'WAIT 53265,128', LOAD: 'LOAD "FILE",8',
  SAVE: 'SAVE "FILE",8', VERIFY: 'VERIFY "FILE",8', DEF: 'DEF FN F(X)=X*X', POKE: 'POKE 53281,5',
  'PRINT#': 'PRINT#1,A$', PRINT: 'PRINT "HELLO"', CONT: 'CONT', LIST: 'LIST 10-100',
  CLR: 'CLR', CMD: 'CMD 4', SYS: 'SYS 49152', OPEN: 'OPEN 4,4',
  CLOSE: 'CLOSE 4', GET: 'GET A$', NEW: 'NEW', 'TAB(': 'PRINT TAB(10);"X"',
  TO: 'FOR I=1 TO 10', FN: 'Y=FN F(3)', 'SPC(': 'PRINT SPC(5);"X"', THEN: 'IF A THEN 100',
  NOT: 'NOT A', STEP: 'FOR I=10 TO 1 STEP -1', '+': 'A+B', '-': 'A-B',
  '*': 'A*B', '/': 'A/B', '^': 'A^B', AND: 'A AND B', OR: 'A OR B',
  '>': 'A>B', '=': 'A=B', '<': 'A<B', SGN: 'SGN(X)', INT: 'INT(X)', ABS: 'ABS(X)',
  USR: 'USR(X)', FRE: 'FRE(0)', POS: 'POS(0)', SQR: 'SQR(X)', RND: 'RND(1)',
  LOG: 'LOG(X)', EXP: 'EXP(X)', COS: 'COS(X)', SIN: 'SIN(X)', TAN: 'TAN(X)',
  ATN: 'ATN(X)', PEEK: 'PEEK(53281)', LEN: 'LEN(A$)', 'STR$': 'STR$(X)', VAL: 'VAL(A$)',
  ASC: 'ASC(A$)', 'CHR$': 'CHR$(147)', 'LEFT$': 'LEFT$(A$,3)', 'RIGHT$': 'RIGHT$(A$,3)',
  'MID$': 'MID$(A$,2,3)', GO: 'GO TO 100'
};

export function basicCompletions(line: string, offset: number) {
  const before = line.slice(0, offset);
  // A space at the caret lets the tokenizer distinguish open strings and
  // DATA fields from a closing quote or a statement separator.
  const parts = Array.from(scan(before + ' '));
  const context = parts[parts.length - 1]!;
  if (context.scopes === 'string' || context.scopes === 'comment') return [];

  let start = offset - (/[a-zA-Z]+[$#]?$/.exec(before)?.[0].length ?? 0);
  // Compact BASIC can have adjacent tokens, e.g. THENPRINT or PRINTCHR$.
  for (const part of parts) {
    if (part.startIndex < start || part.scopes !== 'keyword') continue;
    if (keywords.some(word => word.startsWith(before.slice(start).toUpperCase()))) break;
    start = part.startIndex + part.text.length;
  }
  const prefix = before.slice(start).toUpperCase();
  return keywords.filter(word => word.startsWith(prefix)).map(word => {
    const complete = line.slice(start, start + word.length).toUpperCase() === word;
    const end = complete ? start + word.length
      : word.endsWith('(') && line[offset] === '(' ? offset + 1 : offset;
    const isFunction = word.endsWith('(') || (keywords.indexOf(word) >= keywords.indexOf('SGN') && word !== 'GO');
    const kind: 'Function' | 'Operator' | 'Keyword' = isFunction
      ? 'Function' : /^[+*/^=<>-]$|^(AND|OR|NOT)$/.test(word) ? 'Operator' : 'Keyword';
    return { word, start, end, kind, example: examples[word] };
  });
}

function petscii(text: string, literal: boolean): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (literal && c === '{') {
      const end = text.indexOf('}', i + 1);
      const name = text.slice(i + 1, end).toUpperCase();
      const value = /^\$[0-9A-F]{2}$/.test(name) ? parseInt(name.slice(1), 16) : controls.get(name);
      if (end < 0 || !value || value === 34) {
        throw new Error('Invalid PETSCII escape. Use {CLR}, {HOME} or {$HH} excluding $00 and $22.');
      }
      bytes.push(value);
      i = end;
    } else if (c === '£' || c === '↑' || c === '←' || c === 'π') {
      bytes.push(c === '£' ? 92 : c === '↑' ? 94 : c === '←' ? 95 : 255);
    } else if (/^[\x20-\x5b\x5d\x5ea-z]$/.test(c)) {
      bytes.push(c.toUpperCase().charCodeAt(0));
    } else {
      throw new Error('Unsupported BASIC V2 character ' + JSON.stringify(c) + '.');
    }
  }
  return bytes;
}

export function compileC64Basic(source: string): Uint8Array {
  const bytes = [1, 8];
  let previous = -1;
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  for (const [index, line] of lines.entries()) {
    if (/^ *$/.test(line)) continue;
    try {
      const match = /^ *(\d+) */.exec(line);
      if (!match) throw new Error('Expected a BASIC line number.');
      const number = Number(match[1]);
      if (number > 63999 || number <= previous) {
        throw new Error('Use increasing, unique line numbers from 0 to 63999.');
      }
      const body: number[] = [];
      let length = match[0].length;
      for (const part of scan(line.slice(match[0].length))) {
        if (part.code !== undefined) {
          body.push(part.code);
          if (part.scopes === 'comment') {
            const comment = petscii(part.text.slice(3), true);
            body.push(...comment);
            length += 3 + comment.length;
          } else {
            length += part.text.length;
          }
        } else {
          const values = petscii(part.text, part.scopes === 'string');
          body.push(...values);
          length += values.length;
        }
        if (length > 80) throw new Error('A C64 input line can contain at most 80 characters.');
      }
      if (!body.length) throw new Error('A bare line number would delete a line. Provide a statement.');
      const next = 0x0801 + bytes.length - 2 + 5 + body.length;
      if (next + 2 > 0xa000) throw new Error('Program exceeds C64 BASIC memory.');
      bytes.push(next & 255, next >> 8, number & 255, number >> 8, ...body, 0);
      previous = number;
    } catch (error) {
      throw new Error('Source line ' + (index + 1) + ' — ' + (error as Error).message);
    }
  }
  if (previous < 0) throw new Error('Enter a numbered C64 BASIC V2 program first.');
  return Uint8Array.from([...bytes, 0, 0]);
}
