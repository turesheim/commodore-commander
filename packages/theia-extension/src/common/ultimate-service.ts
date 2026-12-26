import type { UltimateInfo } from '@commodore-commander/ultimate-runtime';

export const UltimateServicePath = '/services/commodore-commander/ultimate';
export const UltimateService = Symbol('UltimateService');

export type UltimateProfile = { id: string; name: string; host: string };

export interface UltimateService {
  validateHost(host: string): Promise<string>;
  setPassword(host: string, password: string): Promise<void>;
  info(host: string): Promise<UltimateInfo>;
  runPrg(host: string, resourceUri: string): Promise<void>;
}
