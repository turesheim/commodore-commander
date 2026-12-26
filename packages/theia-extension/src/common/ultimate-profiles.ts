import type { UltimateProfile } from './ultimate-service';

export function suggestDeviceId(name: string, profiles: readonly UltimateProfile[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'c64u';
  const ids = new Set(profiles.map(profile => profile.id));
  let id = base;
  for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
  return id;
}

export async function chooseDevice(
  profiles: readonly UltimateProfile[],
  id: string | undefined,
  add: (id?: string) => Promise<UltimateProfile | undefined>,
  pick: () => Promise<UltimateProfile | undefined>
): Promise<UltimateProfile | undefined> {
  if (id !== undefined) return profiles.find(profile => profile.id === id) ?? add(id);
  if (!profiles.length) return add();
  return profiles.length === 1 ? profiles[0] : pick();
}
