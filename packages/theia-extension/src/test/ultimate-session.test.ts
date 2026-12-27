import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { UltimateSession } from '../common/ultimate-session';
import { UltimateServiceImpl } from '../node/ultimate-service-impl';

test('offline, cancellation and unsupported actions do not replay on device refresh', async t => {
  let offline = false;
  let firmware = '3.14';
  const sent: string[] = [];
  const server = createServer((req, res) => {
    req.resume();
    if (req.method !== 'GET') sent.push(req.url!);
    if (offline) return req.socket.destroy();
    if (req.url === '/v1/machine:reboot') res.statusCode = 501;
    res.end(JSON.stringify({ version: '0.1', firmware_version: firmware, errors: [] }));
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const service = new UltimateServiceImpl({
    async getPassword() { return undefined; },
    async setPassword() { assert.fail(); },
    async deletePassword() { assert.fail(); }
  });
  const session = new UltimateSession('127.0.0.1:' + address.port, service, () => {});
  const yes = async () => true;
  const cancel = async () => undefined;
  await assert.rejects(session.control('reset', yes), /Refresh/);
  await session.refresh();
  assert.equal(session.current, true);
  assert.equal(await session.control('reset', cancel), false);
  assert.equal(await session.cartridge('file:///missing.crt', cancel), false);
  assert.deepEqual(sent, []);
  await session.control('pause', yes);
  await assert.rejects(session.control('reboot', yes), /does not support/);
  await session.refresh();
  await assert.rejects(session.control('reboot', yes), /does not support/);
  const folder = await mkdtemp(join(tmpdir(), 'cc-ultimate-session-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'demo.prg');
  await writeFile(file, Buffer.from([1, 8, 96]));
  await session.runProgram(pathToFileURL(file).href);
  offline = true;
  await assert.rejects(session.refresh(), /Cannot reach/);
  assert.equal(session.current, false);
  assert.equal(session.info?.firmware, '3.14');
  await assert.rejects(session.control('reset', yes), /Refresh/);
  await assert.rejects(session.runProgram('file:///missing.prg'), /ENOENT/);
  assert.equal(session.lastProgram, pathToFileURL(file).href);
  offline = false;
  firmware = '3.15';
  await session.refresh();
  assert.equal(session.current, true);
  assert.equal(session.unsupported.size, 0);
  session.checkedAt = Date.now() - 61000;
  assert.equal(session.current, false);
  await assert.rejects(session.control('reset', yes), /Refresh/);
  assert.deepEqual(sent, ['/v1/machine:pause', '/v1/machine:reboot', '/v1/runners:run_prg']);
});
