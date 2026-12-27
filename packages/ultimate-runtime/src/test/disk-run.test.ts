import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { diskBootProgram, UltimateClient } from '../index';

function disk() {
  const image = Buffer.alloc(683 * 256);
  image.set([0x82, 1, 0], 358 * 256 + 2); // First directory entry, track 18 sector 1.
  image.set([1, 1, 1, 8, 0xaa]);
  image.set([0, 3, 0xbb, 0xcc], 256);
  return image;
}

test('disk boot follows the first closed PRG across sectors and excludes padding', () => {
  const image = disk();
  const program = Buffer.concat([image.subarray(2, 256), Buffer.from([0xbb, 0xcc])]);
  assert.deepEqual(diskBootProgram(image), program);
  assert.deepEqual(diskBootProgram(Buffer.concat([image, Buffer.alloc(683)])), program);
  image[1] = 0;
  assert.throws(() => diskBootProgram(image), /sector chain/);
  image[1] = 21;
  assert.throws(() => diskBootProgram(image), /sector chain/);
  image[358 * 256 + 2] = 0x02;
  assert.throws(() => diskBootProgram(image), /No closed PRG/);
});

test('Ultimate mounts the selected disk on device 8 before running its PRG', async t => {
  const image = disk();
  const writes: string[] = [];
  let fail = false;
  let bus = 8;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.end(JSON.stringify({ errors: [], drives: [
        { b: { enabled: true, bus_id: bus, image_file: '', image_path: '' } }
      ] }));
      return;
    }
    writes.push(req.url!);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const form = await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': req.headers['content-type']! }
    }).formData();
    const file = form.get('file');
    assert(file && typeof file !== 'string');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), req.url?.includes(':mount') ? image : diskBootProgram(image));
    res.end(JSON.stringify({ errors: fail ? ['Cannot mount'] : [] }));
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const client = new UltimateClient('127.0.0.1:' + address.port);
  const [drive] = await client.drives();
  const run = () => client.runDisk(drive, image, 'test.d64');
  const mount = '/v1/drives/b:mount?type=d64&mode=readonly';
  await run();
  assert.deepEqual(writes, [mount, '/v1/runners:run_prg']);
  writes.length = 0;
  fail = true;
  await assert.rejects(run());
  assert.deepEqual(writes, [mount]);
  bus = 9;
  await assert.rejects(run(), /changed/);
  await assert.rejects(client.runDisk(drive, Buffer.alloc(image.length), 'empty.d64'), /No closed PRG/);
  assert.deepEqual(writes, [mount]);
});
