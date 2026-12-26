// npm run ricochet:c64u resets the target and starts the multi-tune PRG.
// Override C64U_HOST for another machine. Set C64U_PASSWORD if required.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const games = join(root, 'example-workspace/music/games');
const host = process.env.C64U_HOST || '10.0.0.111';

function build() {
  const temp = mkdtempSync(join(games, '.ricochet-'));
  try {
    const prg = join(temp, 'Ricochet.prg');
    execFileSync('java', [
      '-Dsidscore.kickass.jar=' + join(root, 'resources/KickAss.jar'),
      '-jar', join(root, 'resources/sidscore-cli-0.10.0.jar'),
      join(root, 'example-workspace/ricohet/Ricochet.sidscore'), '--no-play', '--prg', prg
    ], { cwd: root, stdio: 'inherit' });
    const bytes = readFileSync(prg);
    if (bytes.length <= 2) throw new Error('Empty PRG');
    const output = join(games, 'Ricochet.prg');
    renameSync(prg, output);
    console.log(`Built ${output} (${bytes.length} bytes)`);
    return bytes;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function launch(bytes) {
  const body = new FormData();
  body.append('file', new Blob([bytes], { type: 'application/octet-stream' }), 'Ricochet.prg');
  const password = process.env.C64U_PASSWORD;
  const response = await fetch(`http://${host}/v1/runners:run_prg`, {
    method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: password ? { 'X-Password': password } : {}
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  const { errors } = await response.json();
  if (!Array.isArray(errors)) throw new Error('Unexpected C64U response');
  if (errors.length) throw new Error(errors.join(', '));
  console.log(`C64U at ${host} accepted Ricochet.prg for execution.`);
}

try {
  await launch(build());
} catch (error) {
  console.error(`Ricochet launch failed (${host}): ${error.cause?.message || error.message}`);
  process.exitCode = 1;
}
