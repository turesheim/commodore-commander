import type { MemorySnapshot } from './ultimate-memory';
import type { DeviceEntry, UltimateDrive, MachineCommand, UltimateInfo } from '@commodore-commander/ultimate-runtime';

export const UltimateServicePath = '/services/commodore-commander/ultimate';
export const UltimateService = Symbol('UltimateService');

export type UltimateProfile = { id: string; name: string; host: string };

export type DiskSource = { localUri: string } | { devicePath: string };

export interface UltimateService {
  startMonitor(host: string): Promise<string>;
  readMonitor(token: string): Promise<import('@commodore-commander/ultimate-runtime').MonitorFrame | undefined>;
  stopMonitor(token: string): Promise<void>;
  readMemory(host: string, expression: string, length: number, debugUri?: string): Promise<MemorySnapshot>;
  drives(host: string): Promise<UltimateDrive[]>;
  mount(host: string, drive: UltimateDrive, source: DiskSource): Promise<void>;
  eject(host: string, drive: UltimateDrive): Promise<void>;
  listStorage(host: string, folder: string): Promise<DeviceEntry[]>;
  uploadFile(host: string, folder: string, localUri: string, overwrite: boolean, token: string): Promise<void>;
  uploadProgress(token: string): Promise<number | undefined>;
  cancelUpload(token: string): Promise<void>;
  validateHost(host: string): Promise<string>;
  setPassword(host: string, password: string): Promise<void>;
  info(host: string, password?: string): Promise<UltimateInfo>;
  sidSongs(resourceUri: string): Promise<{ count: number; start: number }>;
  playSid(host: string, resourceUri: string, song?: number): Promise<void>;
  /** False means the device explicitly reported an unsupported endpoint. */
  machine(host: string, command: MachineCommand): Promise<boolean>;
  runCrt(host: string, resourceUri: string): Promise<boolean>;
  runDisk(host: string, resourceUri: string, drive: UltimateDrive): Promise<void>;
  runPrg(host: string, resourceUri: string): Promise<void>;
}
