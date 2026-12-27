import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { supportsEmbeddedTransport } from './e2e/vice-environment';

test('embedded transport probe rejects stock VICE unknown option output', async () => {
  const vice = await writeExecutable(
    'stock-vice',
    [
      '#!/bin/sh',
      'echo "Unknown option \'-cc-embed\'."',
      'echo "Error parsing command-line options, bailing out."',
      'exit 1'
    ]
  );

  assert.equal(supportsEmbeddedTransport(vice), false);
});

test('embedded transport probe rejects ordinary output and incompatible greetings', async () => {
  for (const output of [
    'VICE 3.10',
    'CCV1 {"type":"hello","protocol":"other"}',
    'CCV1 {"type":"status","state":"running"}'
  ]) {
    const vice = await writeExecutable('stock-vice', ['#!/bin/sh', `echo '${output}'`]);
    assert.equal(supportsEmbeddedTransport(vice), false);
  }
});

test('embedded transport probe rejects a failed launch', () => {
  assert.equal(supportsEmbeddedTransport(path.join(os.tmpdir(), 'cc-nonexistent-vice')), false);
});

test('embedded transport probe accepts the patched runtime handshake', async () => {
  const vice = await writeExecutable(
    'patched-vice',
    [
      '#!/bin/sh',
      '[ "$1" = "-cc-embed" ] && [ "$2" = "-version" ] || exit 1',
      `echo 'CCV1 {"type":"hello","protocol":"commodore-vice-embed-v1"}'`,
      'echo "VICE 3.10"',
      'exit 0'
    ]
  );

  assert.equal(supportsEmbeddedTransport(vice), true);
});

async function writeExecutable(name: string, lines: readonly string[]): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cc-vice-probe-'));
  const executable = path.join(directory, name);
  await writeFile(executable, `${lines.join('\n')}\n`, 'utf8');
  await chmod(executable, 0o755);
  return executable;
}
