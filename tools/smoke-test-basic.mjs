// node tools/smoke-test-basic.mjs <packaged Commodore Commander executable>
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (!process.argv[2]) throw new Error('Provide the packaged Electron executable path.');
const executable = path.resolve(process.argv[2]);
const outputDir = await mkdtemp(path.join(tmpdir(), 'cc-basic-test-'));
console.log('BASIC test artifacts', outputDir);
const workspace = path.join(outputDir, 'workspace');
await mkdir(workspace);
const sourcePath = path.join(workspace, 'hello.bas');
const guide = await readFile(new URL('../bundled-docs/editing-user-guide.md', import.meta.url), 'utf8');
const example = /```basic\n([\s\S]*?)```/.exec(guide)?.[1];
if (!example) throw new Error('Missing BASIC example in the editing guide.');
await writeFile(sourcePath, example);
const config = path.join(outputDir, 'capture.json');
const edited = example.replace('53281,5', '53281,2').replace('REM', 'REM £↑←π');
const command = commandId => ({ type: 'executeCommand', commandId });
const stop = { type: 'powerOffMachine' };
const captures = ['green', 'red', 'red', 'green'].map((color, index) => ({
  sourcePath,
  outputPath: path.join(outputDir, index + '-' + color + '.png'),
  source: [undefined, edited, undefined, example][index],
  steps: [
    command('commodoreCommander.basic.run'),
    { type: 'waitForBasicBackground', color }
  ],
  afterSteps: [[], [command('core.saveAll'), stop], [stop], [stop]][index]
}));
// A second application session checks that the saved source is reopened from disk.
for (const [index, batch] of [captures.slice(0, 2), captures.slice(2)].entries()) {
  if (index === 0) {
    batch.push({
      sourcePath, source: '10 pri', marker: { needle: 'pri' },
      outputPath: path.join(outputDir, 'suggestions.png'),
      steps: [
        command('editor.action.triggerSuggest'),
        { type: 'waitForVisibleText', selector: '.suggest-widget', text: 'PRINT#' }
      ]
    });
  }
  await writeFile(config, JSON.stringify({
    outputDir, sourcePath, viewportWidth: 1440, viewportHeight: 900, timeoutMs: 60000, captures: batch
  }));
  const child = spawn(executable, [
    '--force-device-scale-factor=1', '--disable-gpu', '--user-data-dir=' + path.join(outputDir, 'profile-' + index), workspace
  ], {
    stdio: 'inherit',
    env: { ...process.env, TMPDIR: outputDir, TEMP: outputDir, TMP: outputDir, COMMODORE_COMMANDER_SCREEN_CAPTURE_CONFIG: config }
  });
  const [code] = await once(child, 'exit');
  if (code !== 0) throw new Error('Packaged BASIC playback failed.');
  if ((await readFile(sourcePath, 'utf8')).replaceAll('\r\n', '\n') !== edited) {
    throw new Error('The saved UTF-8 BASIC program changed.');
  }
}
for (const capture of captures) await stat(capture.outputPath);

if ((await readdir(outputDir)).some(name => name.startsWith('cc-basic-'))) {
  throw new Error('Temporary BASIC program left behind after power off.');
}
