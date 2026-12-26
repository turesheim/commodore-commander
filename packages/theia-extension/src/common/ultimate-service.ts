import type { UltimateInfo } from '@commodore-commander/ultimate-runtime';

export const UltimateServicePath = '/services/commodore-commander/ultimate';
export const UltimateService = Symbol('UltimateService');

export type UltimateProfile = { id: string; name: string; host: string };

export interface UltimateService {
  validateHost(host: string): Promise<string>;
  setPassword(host: string, password: string): Promise<void>;
  info(host: string, password?: string): Promise<UltimateInfo>;
  sidSongs(resourceUri: string): Promise<{ count: number; start: number }>;
  playSid(host: string, resourceUri: string, song?: number): Promise<void>;
  runPrg(host: string, resourceUri: string): Promise<void>;
}
