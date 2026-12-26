import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { setTimeout as wait } from 'node:timers/promises';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { KeyStoreService } from '@theia/core/lib/common/key-store';
import { UltimateServiceImpl } from '../node/ultimate-service-impl';

test('PRG launches use only the selected endpoint’s credentials and reject invalid files locally', async t => {
  const passwords = new Map<string, string>();
  const keys = {
    async setPassword(service, account, value) { passwords.set(service + account, value); },
    async getPassword(service, account) { return passwords.get(service + account); },
    async deletePassword(service, account) { return passwords.delete(service + account); }
  } satisfies Pick<KeyStoreService, 'setPassword' | 'getPassword' | 'deletePassword'>;
  const service = new UltimateServiceImpl(keys);
  const headers: unknown[] = [];
  const server = createServer((req, res) => {
    headers.push(req.headers['x-password']);
    req.resume();
    res.end('{"errors":[]}');
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const host = '127.0.0.1:' + address.port;
  const folder = await mkdtemp(join(tmpdir(), 'cc-ultimate-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'test game.prg');
  const uri = pathToFileURL(file).href;
  await assert.rejects(service.runPrg(host, uri + '.txt'), /local PRG/);
  await assert.rejects(service.runPrg(host, uri), /ENOENT/);
  await writeFile(file, Buffer.alloc(65539));
  await assert.rejects(service.runPrg(host, uri), /Invalid PRG/);
  assert.equal(headers.length, 0);
  await writeFile(file, Buffer.from([1, 8, 96]));
  await service.setPassword('other.local', 'other');
  await service.runPrg(host, uri);
  await service.setPassword(host, 'office');
  await service.runPrg(host, uri);
  await service.setPassword(host, '');
  await service.runPrg(host, uri);
  assert.deepEqual(headers, [undefined, 'office', undefined]);
});

test('Test Connection uses a trial password without storing it or resetting the device', async t => {
  const service = new UltimateServiceImpl({
    async getPassword() { return 'saved'; },
    async setPassword() { assert.fail('Test Connection changed the key store'); },
    async deletePassword() { assert.fail('Test Connection changed the key store'); }
  });
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers['x-password']}`);
    res.end('{"version":"0.1","errors":[]}');
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const host = '127.0.0.1:' + address.port;
  await service.info(host, 'trial');
  await service.info(host);
  assert.deepEqual(seen, [
    'GET /v1/version trial', 'GET /v1/info trial',
    'GET /v1/version saved', 'GET /v1/info saved'
  ]);
});

test('monitor rolls back partial startup, isolates its owner and releases sockets after signal loss', async t => {
  const service = new UltimateServiceImpl({
    async getPassword() { return 'secret'; },
    async setPassword() {},
    async deletePassword() { return true; }
  });
  const paths: string[] = [];
  let rejectAudio = true;
  const server = createServer((req, res) => {
    assert.equal(req.headers['x-password'], 'secret');
    assert.equal(req.method, 'PUT');
    paths.push(req.url!);
    res.end(JSON.stringify({ errors: rejectAudio && req.url?.includes('audio:start') ? ['busy'] : [] }));
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const host = '127.0.0.1:' + address.port;
  await assert.rejects(service.startMonitor(host), /busy/);
  assert.deepEqual(paths, ['/v1/streams/video:start?ip=127.0.0.1', '/v1/streams/audio:start?ip=127.0.0.1',
    '/v1/streams/video:stop']);
  rejectAudio = false;
  const token = await service.startMonitor(host);
  await service.stopMonitor('other window');
  await assert.rejects(service.startMonitor(host), /already|active/);
  const sender = createSocket('udp4');
  t.after(() => sender.close());
  async function frame(id: number, rows = 272) {
    const audio = Buffer.alloc(770, id);
    audio.writeUInt16LE(id);
    sender.send(audio, 11001, '127.0.0.1');
    for (let line = 0; line < rows; line += 4) {
      const packet = Buffer.alloc(780);
      packet.writeUInt16LE(id, 2);
      packet.writeUInt16LE(line === 268 ? line | 0x8000 : line, 4);
      packet.writeUInt16LE(384, 6);
      packet[8] = packet[9] = 4;
      packet.fill(id, 12);
      sender.send(packet, 11000, '127.0.0.1');
      if (line % 16 === 0) await wait(1);
    }
  }
  await frame(1);
  assert.equal((await service.readMonitor(token))?.pixels[0], 1);
  await frame(2, 100);
  await wait(100);
  await frame(3);
  const recovered = await service.readMonitor(token);
  assert.equal(recovered?.dropped, 1);
  assert.equal(recovered?.pixels[0], 3);
  assert.equal(recovered?.audio.at(-1), 3);
  // A prolonged interruption must wake the outstanding reader and stop both streams.
  assert.equal(await service.readMonitor(token), undefined);
  assert.deepEqual(paths.slice(-2), ['/v1/streams/audio:stop', '/v1/streams/video:stop']);
  await service.stopMonitor(token);
  const next = await service.startMonitor(host);
  await frame(4);
  const restarted = await service.readMonitor(next);
  assert.equal(restarted?.pixels[0], 4);
  assert.equal(restarted?.audio.length, 768);
  assert.equal(restarted?.dropped, 0);
  await service.stopMonitor(next);
});
