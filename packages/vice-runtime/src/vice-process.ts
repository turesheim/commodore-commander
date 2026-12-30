import { accessSync } from 'node:fs';
import { access, constants } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { Writable } from 'node:stream';

import {
  VICE_EMBED_COMMAND_FD,
  VICE_EMBED_COMMAND_FD_FLAG,
  VICE_EMBED_FLAG,
  VICE_EMBED_FRAME_PORT_FLAG,
  VICE_EMBED_KEYBOARD_MAPPING_FLAG,
  VICE_EMBED_KEYMAP_INDEX_FLAG,
  VICE_EMBED_MOUSE_GRAB_FLAG,
  VICE_EMBED_SYMBOLIC_KEYMAP_INDEX,
  VICE_EMBED_US_KEYBOARD_MAPPING
} from './vice-launch-flags';

const DEFAULT_TERMINATION_TIMEOUT_MS = 1500;
const DEFAULT_FORCE_KILL_TIMEOUT_MS = 1000;

export interface ViceProcessLaunchOptions {
  program: string;
  cwd: string;
  viceResourcesPath: string;
  viceExecutable: string;
  viceArgs: readonly string[];
  monitorCommandFile?: string;
  enableMonitor?: boolean;
  enableEmbed?: boolean;
  embedFramePort?: number;
  monitorHost?: string;
  monitorPort?: number;
}

export interface ViceProcessLaunchResult {
  child: ChildProcess;
  monitorHost?: string;
  monitorPort?: number;
  command: string;
  args: readonly string[];
  commandInput?: Writable;
}

export interface ViceProcessTerminateOptions {
  signal?: NodeJS.Signals;
  timeoutMs?: number;
  forceKillTimeoutMs?: number;
}

export interface ViceProcessArgsOptions {
  program: string;
  viceArgs: readonly string[];
  embed?: boolean;
  embedFramePort?: number;
  monitorCommandFile?: string;
  monitor?: {
    host: string;
    port: number;
  };
}

export async function launchViceProcess(
  options: ViceProcessLaunchOptions
): Promise<ViceProcessLaunchResult> {
  await assertReadable(options.program, 'PRG file');
  const command = await resolveViceCommand(
    options.viceResourcesPath,
    options.viceExecutable
  );

  const enableMonitor = options.enableMonitor ?? true;
  const monitorHost = enableMonitor ? options.monitorHost ?? '127.0.0.1' : undefined;
  const monitorPort = enableMonitor
    ? options.monitorPort ?? await findAvailablePort(monitorHost!)
    : undefined;
  const args = createViceProcessArgs({
    program: options.program,
    viceArgs: options.viceArgs,
    embed: options.enableEmbed,
    embedFramePort: options.embedFramePort,
    monitorCommandFile: options.monitorCommandFile,
    ...(monitorHost && monitorPort !== undefined
      ? { monitor: { host: monitorHost, port: monitorPort } }
      : {})
  });

  const child = spawn(command, args, {
    cwd: options.cwd,
    env: {
      ...process.env,
      VICE_INITIAL_CWD: options.cwd
    },
    windowsHide: true,
    stdio: options.enableEmbed
      ? (process.platform === 'win32' ? ['pipe', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe', 'pipe'])
      : ['ignore', 'pipe', 'pipe']
  });

  await waitForSpawn(child, command);
  const commandInput = options.enableEmbed
    ? resolveViceCommandInput(child)
    : undefined;
  return {
    child,
    monitorHost,
    monitorPort,
    command,
    args,
    ...(commandInput ? { commandInput } : {})
  };
}

export async function terminateViceProcess(
  child: ChildProcess,
  options: ViceProcessTerminateOptions = {}
): Promise<boolean> {
  if (hasExited(child)) {
    return true;
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TERMINATION_TIMEOUT_MS;
  const forceKillTimeoutMs = options.forceKillTimeoutMs ?? DEFAULT_FORCE_KILL_TIMEOUT_MS;
  const signal = options.signal ?? 'SIGTERM';
  child.kill(signal);
  if (await waitForClose(child, timeoutMs)) {
    return true;
  }

  child.kill('SIGKILL');
  return waitForClose(child, forceKillTimeoutMs);
}

export function createViceProcessArgs(
  options: ViceProcessArgsOptions
): string[] {
  const args = [
    ...(options.embed && !options.viceArgs.includes(VICE_EMBED_FLAG)
      ? [VICE_EMBED_FLAG]
      : []),
    ...(options.embed &&
      options.embedFramePort !== undefined &&
      !options.viceArgs.includes(VICE_EMBED_FRAME_PORT_FLAG)
      ? [VICE_EMBED_FRAME_PORT_FLAG, String(options.embedFramePort)]
      : []),
    ...(options.embed && !options.viceArgs.includes(VICE_EMBED_COMMAND_FD_FLAG)
      ? [VICE_EMBED_COMMAND_FD_FLAG, String(VICE_EMBED_COMMAND_FD)]
      : []),
    ...(options.embed && !hasMouseGrabFlag(options.viceArgs)
      ? [VICE_EMBED_MOUSE_GRAB_FLAG]
      : []),
    ...options.viceArgs,
    ...(options.embed
      ? [
          VICE_EMBED_KEYMAP_INDEX_FLAG,
          VICE_EMBED_SYMBOLIC_KEYMAP_INDEX,
          VICE_EMBED_KEYBOARD_MAPPING_FLAG,
          VICE_EMBED_US_KEYBOARD_MAPPING
        ]
      : [])
  ];

  if (options.monitor) {
    args.push(
      '-binarymonitor',
      '-binarymonitoraddress',
      `${options.monitor.host}:${options.monitor.port}`,
      '-initbreak',
      'ready'
    );
    if (
      options.monitorCommandFile &&
      !hasOptionWithValue(options.viceArgs, '-moncommands')
    ) {
      args.push('-moncommands', options.monitorCommandFile);
    }
  }

  return [...withViceConfig(args, options.program), options.program];
}

export async function assertReadable(
  filePath: string,
  description: string
): Promise<void> {
  try {
    await access(filePath, constants.R_OK);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${description} is not readable: ${filePath}. ${message}`);
  }
}

export async function assertExecutable(
  filePath: string,
  description: string
): Promise<void> {
  try {
    await access(filePath, constants.X_OK);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${description} is not executable: ${filePath}. ${message}`);
  }
}

function hasMouseGrabFlag(viceArgs: readonly string[]): boolean {
  return viceArgs.includes(VICE_EMBED_MOUSE_GRAB_FLAG) ||
    viceArgs.includes('+mouse');
}

function hasOptionWithValue(
  viceArgs: readonly string[],
  option: string
): boolean {
  return viceArgs.includes(option);
}

// VICE 3.10 only reads -config in the initial option scan. After an ordinary
// option (even -mouse), it accepts the flag but silently ignores the file.
export function withViceConfig(
  args: readonly string[], program?: string, platform: NodeJS.Platform = process.platform
): string[] {
  const early: string[] = [];
  const remaining: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-config' || arg === '--config') {
      if (i + 1 >= args.length) {
        throw new Error(`${arg} requires a VICE configuration file path.`);
      }
      early.push(arg, args[++i]);
    } else if (arg === '-default' || arg === '--default') {
      early.push(arg);
    } else {
      remaining.push(arg);
    }
  }
  if (!early.length && program) {
    const file = findViceConfig(path.dirname(program));
    if (file) {
      early.push('-config', file);
    }
  }
  // The Machine view scales the VIC-II pixels itself. Doubling both axes
  // in VICE would quadruple each socket record without adding detail.
  const filter = remaining.lastIndexOf('-VICIIfilter');
  if (remaining.includes(VICE_EMBED_FLAG) && filter >= 0 && remaining[filter + 1] === '0' &&
      !early.some(arg => arg === '-config' || arg === '--config') &&
      !remaining.some(arg => arg === '-VICIIdsize' || arg === '+VICIIdsize')) {
    remaining.push('+VICIIdsize');
  }
  // Small CoreAudio fragments can block VICE after autostart on Bluetooth
  // outputs. Size 3 requests 256 samples at 48 kHz. Respect custom audio
  // options and configuration files, including auto-discovered vice.ini.
  if (platform === 'darwin' && remaining.includes(VICE_EMBED_FLAG) &&
      !early.some(arg => arg === '-config' || arg === '--config') &&
      !remaining.some(arg => ['+sound', '-sounddev', '-soundfragsize'].includes(arg))) {
    remaining.push('-soundfragsize', '3');
  }
  return [...early, ...remaining];
}

function findViceConfig(directory: string): string | undefined {
  const candidate = path.join(directory, 'vice.ini');
  try {
    accessSync(candidate);
    return candidate;
  } catch {
    const parent = path.dirname(directory);
    return parent === directory ? undefined : findViceConfig(parent);
  }
}

function waitForSpawn(
  child: ChildProcess,
  command: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', (error) => {
      reject(new Error(`Failed to start VICE: ${command}. ${error.message}`));
    });
  });
}

function waitForClose(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasExited(child)) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      child.off('close', closeListener);
      resolve(false);
    }, timeoutMs);
    const closeListener = (): void => {
      clearTimeout(timeout);
      resolve(true);
    };
    child.once('close', closeListener);
  });
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

export function resolveViceCommandInput(child: ChildProcess): Writable | undefined {
  const commandInput = child.stdio[VICE_EMBED_COMMAND_FD];
  return isWritableStream(commandInput) ? commandInput : child.stdin ?? undefined;
}

function isWritableStream(value: unknown): value is Writable {
  return Boolean(
    value &&
    typeof (value as Writable).write === 'function' &&
    typeof (value as Writable).writable === 'boolean'
  );
}

function findAvailablePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a VICE binary monitor port.'));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

export async function resolveViceCommand(
  viceResourcesPath: string,
  viceExecutable: string
): Promise<string> {
  const executable = normalizedExecutableName(viceExecutable);
  if (isPathLike(executable)) {
    const command = path.resolve(executable);
    await assertExecutable(command, `VICE emulator ${viceExecutable}`);
    return command;
  }

  for (const candidate of viceCommandCandidates(viceResourcesPath, executable)) {
    if (await isExecutable(candidate)) {
      return candidate;
    }
  }

  return executable;
}

function viceCommandCandidates(
  viceResourcesPath: string,
  viceExecutable: string
): string[] {
  const executableNames = process.platform === 'win32' &&
    !viceExecutable.toLowerCase().endsWith('.exe')
    ? [viceExecutable, `${viceExecutable}.exe`]
    : [viceExecutable];
  return executableNames.flatMap((executableName) => [
    path.join(viceResourcesPath, 'bin', executableName),
    path.join(viceResourcesPath, executableName)
  ]);
}

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function normalizedExecutableName(viceExecutable: string): string {
  return viceExecutable.trim() || 'x64sc';
}

function isPathLike(value: string): boolean {
  return path.isAbsolute(value) || /[\\/]/u.test(value);
}
