import type { KickAssemblerProgramSummary } from './kick-assembler-build-service';

export const ULTIMATE_TYPE = 'commodore-ultimate';

export function selectUltimateProgram(programs: readonly KickAssemblerProgramSummary[],
  matches: (uri: string) => boolean): KickAssemblerProgramSummary {
  const candidates = programs.filter(p => matches(p.runProgramUri));
  if (candidates.length !== 1) {
    throw new Error('The launch program must match exactly one KickAssembler runProgram in the active profile.');
  }
  return candidates[0];
}

// A successful task can still have built another program. Require the selected
// output to have been created or rewritten before allowing a hardware reset.
export async function buildFreshProgram(revision: () => Promise<string | undefined>,
  build: () => Promise<boolean>): Promise<void> {
  const before = await revision();
  if (!await build()) throw new Error('Build failed or was cancelled. Nothing was sent.');
  const after = await revision();
  if (!after || after === before) throw new Error('Build did not update the selected output. Nothing was sent.');
}

export async function launchConfirmedProgram(
  confirm: () => Promise<boolean | undefined>,
  prepare: (() => Promise<void>) | undefined,
  send: () => Promise<void>
): Promise<boolean> {
  if (!await confirm()) return false;
  await prepare?.();
  await send();
  return true;
}
