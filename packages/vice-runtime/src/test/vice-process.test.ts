import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, cp, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  createViceProcessArgs,
  withViceConfig,
  launchViceProcess,
  resolveViceCommand,
  terminateViceProcess
} from '../vice-process';
import { VICE_EMBED_COMMAND_FD } from '../vice-launch-flags';

test('no-debug process launch preserves the working directory and environment', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'cc-vice-launch-'));
  try {
    const program = path.join(tempRoot, 'fake-vice.cjs');
    await writeFile(program, 'console.log(JSON.stringify({ cwd: process.cwd(), initialCwd: process.env.VICE_INITIAL_CWD }));');
    const launch = await launchViceProcess({
      program,
      cwd: tempRoot,
      viceResourcesPath: tempRoot,
      viceExecutable: process.execPath,
      viceArgs: [],
      enableMonitor: false
    });
    let output = '';
    launch.child.stdout!.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    const [exitCode] = await once(launch.child, 'close');
    assert.equal(exitCode, 0);
    const state = JSON.parse(output);
    assert.equal(state.cwd, await realpath(tempRoot));
    assert.equal(state.initialCwd, tempRoot);
    assert.equal(launch.monitorPort, undefined);
    assert.equal(launch.commandInput, undefined);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('createViceProcessArgs omits binary monitor arguments when monitor is disabled', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: ['-config', '/workspace/vice.ini']
  });

  assert.deepEqual(args, [
    '-config',
    '/workspace/vice.ini',
    '/workspace/out/main.prg'
  ]);
  assert.equal(args.includes('-binarymonitor'), false);
  assert.equal(args.includes('-binarymonitoraddress'), false);
  assert.equal(args.includes('-initbreak'), false);
});

test('createViceProcessArgs includes binary monitor arguments for debug launches', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: ['-config', '/workspace/vice.ini'],
    monitor: {
      host: '127.0.0.1',
      port: 6502
    }
  });

  assert.deepEqual(args, [
    '-config',
    '/workspace/vice.ini',
    '-binarymonitor',
    '-binarymonitoraddress',
    '127.0.0.1:6502',
    '-initbreak',
    'ready',
    '/workspace/out/main.prg'
  ]);
});

test('createViceProcessArgs passes generated monitor command files to VICE', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: ['-config', '/workspace/vice.ini'],
    monitorCommandFile: '/tmp/kick-assembler-labels.vs',
    monitor: {
      host: '127.0.0.1',
      port: 6502
    }
  });

  assert.deepEqual(args, [
    '-config',
    '/workspace/vice.ini',
    '-binarymonitor',
    '-binarymonitoraddress',
    '127.0.0.1:6502',
    '-initbreak',
    'ready',
    '-moncommands',
    '/tmp/kick-assembler-labels.vs',
    '/workspace/out/main.prg'
  ]);
});

test('createViceProcessArgs respects explicit monitor command files', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: ['-moncommands', '/workspace/custom.vs'],
    monitorCommandFile: '/tmp/kick-assembler-labels.vs',
    monitor: {
      host: '127.0.0.1',
      port: 6502
    }
  });

  assert.deepEqual(args, [
    '-moncommands',
    '/workspace/custom.vs',
    '-binarymonitor',
    '-binarymonitoraddress',
    '127.0.0.1:6502',
    '-initbreak',
    'ready',
    '/workspace/out/main.prg'
  ]);
});

test('createViceProcessArgs enables the embedded VICE transport when requested', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: ['-model', 'c64'],
    embed: true,
    embedFramePort: 6510
  });

  assert.deepEqual(args, [
    '-cc-embed',
    '-cc-frame-port',
    '6510',
    '-cc-command-fd',
    String(VICE_EMBED_COMMAND_FD),
    '-mouse',
    '-model',
    'c64',
    '-keymap',
    '0',
    '-keyboardmapping',
    '0',
    ...(process.platform === 'darwin' ? ['-soundfragsize', '3'] : []),
    '/workspace/out/main.prg'
  ]);
});

test('createViceProcessArgs allows embedded launch args to override mouse grab', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: ['+mouse', '-model', 'c64'],
    embed: true,
    embedFramePort: 6510
  });

  assert.deepEqual(args, [
    '-cc-embed',
    '-cc-frame-port',
    '6510',
    '-cc-command-fd',
    String(VICE_EMBED_COMMAND_FD),
    '+mouse',
    '-model',
    'c64',
    '-keymap',
    '0',
    '-keyboardmapping',
    '0',
    ...(process.platform === 'darwin' ? ['-soundfragsize', '3'] : []),
    '/workspace/out/main.prg'
  ]);
});

test('createViceProcessArgs pins embedded keyboard mapping after config files', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: ['-config', '/workspace/vice.ini'],
    embed: true,
    embedFramePort: 6510
  });

  assert.deepEqual(args, [
    '-config',
    '/workspace/vice.ini',
    '-cc-embed',
    '-cc-frame-port',
    '6510',
    '-cc-command-fd',
    String(VICE_EMBED_COMMAND_FD),
    '-mouse',
    '-keymap',
    '0',
    '-keyboardmapping',
    '0',
    '/workspace/out/main.prg'
  ]);
});

test('VICE reads the closest vice.ini before profile and embedded options', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vice config-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const out = path.join(root, 'out');
  await mkdir(out);
  const program = path.join(out, 'itema.prg');
  const config = path.join(out, 'vice.ini');
  await writeFile(path.join(root, 'vice.ini'), '[C64SC]\n');
  await writeFile(config, '[C64SC]\nJoyPort1Device=2\n');
  for (const embed of [false, true]) {
    const args = createViceProcessArgs({
      program, embed, viceArgs: ['-VICIIglfilter', '0', '-model', 'c64']
    });
    assert.deepEqual(args.slice(0, 2), ['-config', config]);
    assert.equal(args[args.length - 1], program);
  }
  const explicit = path.join(root, 'custom.ini');
  for (const flag of ['-config', '--config']) {
    const args = createViceProcessArgs({ program, viceArgs: ['-model', 'c64', flag, explicit] });
    assert.deepEqual(args, [flag, explicit, '-model', 'c64', program]);
  }
  assert.deepEqual(createViceProcessArgs({ program, viceArgs: ['-default'] }), ['-default', program]);
});

test('embedded macOS audio uses a safe fragment size unless explicitly configured', () => {
  const embedded = ['-cc-embed', '-mouse'];
  assert.deepEqual(withViceConfig(embedded, undefined, 'darwin'),
    [...embedded, '-soundfragsize', '3']);
  for (const flags of [['-soundfragsize', '1'], ['-sounddev', 'sdl'], ['+sound']]) {
    const args = [...embedded, ...flags];
    assert.deepEqual(withViceConfig(args, undefined, 'darwin'), args);
  }
  assert.deepEqual(withViceConfig(['-config', 'vice.ini', ...embedded], undefined, 'darwin'),
    ['-config', 'vice.ini', ...embedded]);
  assert.deepEqual(withViceConfig(embedded, undefined, 'linux'), embedded);
  assert.deepEqual(withViceConfig(['-mouse'], undefined, 'darwin'), ['-mouse']);
});

test('standalone VICE honors explicit config without assuming a program directory', () => {
  assert.deepEqual(withViceConfig(['-mouse', '-config', 'custom.ini']),
    ['-config', 'custom.ini', '-mouse']);
  assert.deepEqual(withViceConfig(['-mouse']), ['-mouse']);
  assert.throws(() => withViceConfig(['-config']), /requires a VICE configuration file/u);
});

test('createViceProcessArgs does not duplicate an explicit embedded transport flag', () => {
  const args = createViceProcessArgs({
    program: '/workspace/out/main.prg',
    viceArgs: [
      '-cc-embed',
      '-cc-frame-port',
      '6511',
      '-cc-command-fd',
      '4',
      '-model',
      'c64'
    ],
    embed: true,
    embedFramePort: 6510
  });

  assert.deepEqual(args, [
    '-mouse',
    '-cc-embed',
    '-cc-frame-port',
    '6511',
    '-cc-command-fd',
    '4',
    '-model',
    'c64',
    '-keymap',
    '0',
    '-keyboardmapping',
    '0',
    ...(process.platform === 'darwin' ? ['-soundfragsize', '3'] : []),
    '/workspace/out/main.prg'
  ]);
});

test('terminateViceProcess sends SIGTERM and waits for process exit', async () => {
  const child = spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000);'],
    { stdio: 'ignore' }
  );
  await once(child, 'spawn');

  try {
    const terminated = await terminateViceProcess(child, {
      timeoutMs: 1000,
      forceKillTimeoutMs: 1000
    });

    assert.equal(terminated, true);
    assert.equal(child.signalCode, 'SIGTERM');
  } finally {
    child.kill('SIGKILL');
  }
});

test('terminateViceProcess force-kills a process that ignores SIGTERM', async () => {
  const ignoreSigtermScript = [
    "process.on('SIGTERM', () => {});",
    "process.send?.('ready');",
    'setInterval(() => {}, 1000);'
  ].join(' ');
  const child = spawn(
    process.execPath,
    ['-e', ignoreSigtermScript],
    { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }
  );
  await once(child, 'message');

  try {
    const terminated = await terminateViceProcess(child, {
      timeoutMs: 25,
      forceKillTimeoutMs: 1000
    });

    assert.equal(terminated, true);
    assert.equal(child.signalCode, 'SIGKILL');
  } finally {
    child.kill('SIGKILL');
  }
});

test('terminateViceProcess can use SIGKILL immediately', async () => {
  const child = spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000);'],
    { stdio: 'ignore' }
  );
  await once(child, 'spawn');

  try {
    const terminated = await terminateViceProcess(child, {
      signal: 'SIGKILL',
      timeoutMs: 1000
    });

    assert.equal(terminated, true);
    assert.equal(child.signalCode, 'SIGKILL');
  } finally {
    child.kill('SIGKILL');
  }
});

test('resolveViceCommand accepts an absolute executable path', async () => {
  assert.equal(
    await resolveViceCommand('/missing/vice/resources', process.execPath),
    process.execPath
  );
});

test('resolveViceCommand finds an executable under the VICE resources bin directory', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'cc-vice-runtime-'));
  try {
    const executableName = process.platform === 'win32' ? 'x64sc.exe' : 'x64sc';
    const executablePath = path.join(tempRoot, 'bin', executableName);
    await mkdir(path.dirname(executablePath), { recursive: true });
    await cp(process.execPath, executablePath);
    await chmod(executablePath, 0o755);

    assert.equal(
      await resolveViceCommand(tempRoot, 'x64sc'),
      executablePath
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});


test('embedded launch routes commands to the platform inherited pipe', { timeout: 5000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'cc-vice-command-'));
  const script = path.join(directory, 'emulator.cjs');
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await writeFile(script, `
      const fs = require('node:fs');
      const readline = require('node:readline');
      const input = process.platform === 'win32' ? process.stdin : fs.createReadStream(null, { fd: 3, autoClose: false });
      readline.createInterface({ input }).on('line', line => {
        process.stdout.write(line + '\\n', () => process.exit(0));
      });
    `);
    const launch = await launchViceProcess({
      program: script, cwd: directory, viceResourcesPath: directory,
      viceExecutable: process.execPath, enableMonitor: false, enableEmbed: true,
      // A Node executable stands in for the emulator. Keep its flags after --.
      viceArgs: ['--', script, '-cc-embed', '-cc-command-fd', String(VICE_EMBED_COMMAND_FD), '-mouse']
    });
    child = launch.child;
    assert.ok(launch.commandInput?.writable);
    let output = '';
    child.stdout!.on('data', chunk => { output += chunk.toString(); });
    const closed = once(child, 'close');
    launch.commandInput.write('CCV1 {"type":"reset"}\n');
    assert.equal((await closed)[0], 0);
    assert.equal(output, 'CCV1 {"type":"reset"}\n');
  } finally {
    child?.kill('SIGKILL');
    await rm(directory, { recursive: true, force: true });
  }
});

test('embedded unfiltered VIC-II frames use native pixels unless configured', () => {
  const video = ['-VICIIfilter', '0'];
  const args = ['-cc-embed', ...video];
  assert.deepEqual(withViceConfig(args, undefined, 'linux'), [...args, '+VICIIdsize']);
  for (const custom of [video, [...args, '-VICIIdsize'], [...args, '+VICIIdsize'],
    ['-config', 'vice.ini', ...args], [...args, '-VICIIfilter', '1'], ['-cc-embed', '-TEDfilter', '0']]) {
    assert.deepEqual(withViceConfig(custom, undefined, 'linux'), custom);
  }
});
