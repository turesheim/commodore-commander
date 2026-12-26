import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { UltimateClient } from '@commodore-commander/ultimate-runtime';
import { changedOffsets, resolveMemoryAddress } from '../common/ultimate-memory';
import { UltimateServiceImpl } from '../node/ultimate-service-impl';

test('memory reads reject invalid ranges and incomplete responses without sending any machine commands', async t => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url);
    assert.equal(req.headers['x-password'], 'test');
    res.setHeader('Content-Type', 'application/octet-stream');
    switch (requests.length) {
      case 1: return res.end(Buffer.from([255]));
      case 2: return res.end(Buffer.alloc(4096));
      case 3: return res.end(Buffer.alloc(7));
      case 4: return res.end(Buffer.alloc(9));
      case 5:
        res.setHeader('Content-Type', 'application/json');
        return res.end('{"a":10}');
      default: return req.socket.destroy();
    }
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const client = new UltimateClient('127.0.0.1:' + address.port, 'test');
  for (const [start, length] of [[-1, 1], [0x10000, 1], [65535, 2], [0, 4097], [0, 0], [1.5, 1], [0, NaN]]) {
    await assert.rejects(client.readMemory(start, length), /4096/);
  }
  assert.deepEqual(requests, []);
  assert.deepEqual(await client.readMemory(0xffff, 1), [255]);
  assert.equal((await client.readMemory(0, 4096)).length, 4096);
  await assert.rejects(client.readMemory(1024, 8), /Incomplete/);
  await assert.rejects(client.readMemory(1024, 8), /Invalid/);
  await assert.rejects(client.readMemory(1024, 8), /binary/);
  await assert.rejects(client.readMemory(1024, 8), /Cannot reach/);
  assert.deepEqual(requests, [
    'GET /v1/machine:readmem?address=ffff&length=1',
    'GET /v1/machine:readmem?address=0000&length=4096',
    ...Array(4).fill('GET /v1/machine:readmem?address=0400&length=8')
  ]);
});

test('selected build resolves labels on each read and comparisons require the same range', async t => {
  for (const input of ['$0400', '0x400', '1024']) assert.equal(resolveMemoryAddress(input).address, 1024);
  for (const input of ['$10000', '-1', '1.5', '65536', '']) assert.throws(() => resolveMemoryAddress(input), /Enter/);
  assert.throws(() => resolveMemoryAddress('screen'), /Choose/);
  const dir = await mkdtemp(join(tmpdir(), 'cc-symbols-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'demo.dbg');
  const uri = pathToFileURL(file).href;
  const build = (address: string) => writeFile(file, `<C64debugger>
    <Sources>1,src/demo.asm</Sources>
    <Labels>
      Default,$${address},screen,1,7,1,7,6
      Code,$1000,loop,1,8,1,8,4
      Loader,$2000,loop,1,9,1,9,4
    </Labels>
  </C64debugger>`);
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url!);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.end(Buffer.from([1, requests.length, 3, 255 - requests.length]));
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const host = '127.0.0.1:' + address.port;
  const service = new UltimateServiceImpl({
    async getPassword() { return undefined; },
    async setPassword() { assert.fail(); },
    async deletePassword() { assert.fail(); }
  });
  const read = (label: string) => service.readMemory(host, label, 4, uri);
  await assert.rejects(read('screen'), /Cannot read/);
  await build('0400');
  await assert.rejects(read('Screen'), /not found/);
  await assert.rejects(read('loop'), /Ambiguous.*1000.*2000/);
  assert.deepEqual(requests, []);
  const first = await read('screen');
  assert.equal(first.source, 'src/demo.asm:7');
  const second = await read('screen');
  assert.deepEqual(changedOffsets(first, second), [1, 3]);
  assert.deepEqual(changedOffsets(first, first), []);
  assert.equal(changedOffsets(first, { ...second, bytes: [1] }), undefined);
  await build('0800');
  const next = await read('screen');
  assert.equal(next.address, 2048);
  assert.equal(changedOffsets(second, next), undefined);
});
