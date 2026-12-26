import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFreshPrg, launchConfirmedPrg, selectUltimateProgram } from '../common/ultimate-launch';

test('launch matches the configured output instead of the first program', () => {
  const programs = ['menu', 'game'].map(name => ({
    name, runProgramUri: name + '.prg', entryUri: name + '.asm',
    outputDirectoryUri: 'out', isConfigured: true, machine: 'default'
  }));
  const match = (uri: string) => uri === 'game.prg';
  assert.equal(selectUltimateProgram(programs, match).name, 'game');
  assert.throws(() => selectUltimateProgram([], match), /exactly one/);
  assert.throws(() => selectUltimateProgram([...programs, programs[1]], match), /exactly one/);
});

test('requires one successful build and a fresh PRG before sending', async () => {
  for (const before of [undefined, 'old']) {
    let calls = 0;
    await buildFreshPrg(async () => calls ? 'new' : before, async () => { calls++; return true; });
    assert.equal(calls, 1);
  }
});

test('rejects cancellation, failed tasks, missing output and untouched previous builds', async () => {
  for (const revision of [undefined, 'previous']) {
    await assert.rejects(buildFreshPrg(async () => revision, async () => true), /did not update/);
    await assert.rejects(buildFreshPrg(async () => revision, async () => false), /failed/);
    await assert.rejects(buildFreshPrg(async () => revision, async () => { throw new Error('cancelled'); }), /cancelled/);
  }
});

test('cancel and failed export never upload an old PRG', async () => {
  const calls: string[] = [];
  const upload = async () => { calls.push('upload'); };
  const prepare = async () => { calls.push('export'); };
  assert.equal(await launchConfirmedPrg(async () => false, prepare, upload), false);
  await assert.rejects(launchConfirmedPrg(async () => true, async () => {
    throw new Error('export failed');
  }, upload), /export failed/);
  assert.deepEqual(calls, []);
  assert.equal(await launchConfirmedPrg(async () => true, prepare, upload), true);
  assert.deepEqual(calls, ['export', 'upload']);
});
