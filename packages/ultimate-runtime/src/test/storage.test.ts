import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as http } from 'node:http';
import { createServer, type Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { UltimateClient, UltimateStorage, devicePath } from '../index';

test('remote disk paths stay inside device storage and are encoded once', async t => {
  for (const path of ['../dir', 'file:///dir', '/a/../b', '/a\\b', '/a\r\nLIST', '/a//b', '/a*']) {
    assert.throws(() => devicePath(path), /device path/);
  }
  const writes: string[] = [];
  let image = 'old.d64';
  const server = http(async (req, res) => {
    if (req.method === 'GET') {
      assert.equal(req.url, '/v1/drives');
      res.end(JSON.stringify({ errors: [], drives: [
        { a: { enabled: true, type: '1541', bus_id: 8, image_file: image, image_path: '/USB' } },
        { b: { enabled: false, image_file: '', image_path: '' } }, { softiec: {} }
      ] }));
      return;
    }
    writes.push(req.method + ' ' + req.url);
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const form = await new Response(Buffer.concat(chunks), {
        headers: { 'Content-Type': req.headers['content-type']! }
      }).formData();
      const file = form.get('file');
      assert(file && typeof file !== 'string');
      assert.equal(file.size, 174848);
      assert.equal(file.name, 'demo.d64');
    }
    res.end('{"errors":[]}');
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  const client = new UltimateClient('127.0.0.1:' + address.port);
  const [a, b] = await client.drives();
  assert.equal(a.image, image);
  await assert.rejects(client.eject(b), /unavailable/);
  await assert.rejects(client.mountLocal(a, Buffer.alloc(10), 'demo.d64'), /complete/);
  await assert.rejects(client.mountRemote(a, '/demo.d81'), /Only D64/);
  image = 'changed.d64';
  await assert.rejects(client.eject(a), /changed/);
  await assert.rejects(client.mountRemote(a, '/demo.d64'), /changed/);
  assert.deepEqual(writes, []);
  image = 'old.d64';
  await client.mountRemote(a, '/USB A/100% #1+&.d64');
  await client.mountLocal(a, Buffer.alloc(174848), 'demo.d64');
  await client.eject(a);
  assert.deepEqual(writes, [
    'PUT /v1/drives/a:mount?type=d64&mode=readonly&image=%2FUSB%20A%2F100%25%20%231%2B%26.d64',
    'POST /v1/drives/a:mount?type=d64&mode=readonly', 'PUT /v1/drives/a:remove'
  ]);
});

test('FTP stages, verifies and publishes files only after approval and a complete transfer', async t => {
  const folder = '/USB Disk';
  const files = new Map<string, Buffer>([['Demo.prg', Buffer.from('old')]]);
  const commands: string[] = [];
  let truncate = false;
  let rejectRename = false;
  let cancel: AbortController | undefined;
  const server = createServer(socket => {
    let transfer: Promise<Socket>;
    let from = '';
    const reply = (text: string) => socket.write(text + '\r\n');
    reply('220 Ultimate');
    createInterface({ input: socket }).on('line', async line => {
      const [command, ...args] = line.split(' ');
      const arg = args.join(' ');
      const name = arg.slice(folder.length + 1);
      commands.push(command);
      switch (command) {
        case 'USER': return reply('331 Password');
        case 'PASS': return reply(arg === 'test' ? '230 OK' : '530 Access denied');
        case 'FEAT': return reply('211-Features:\r\n MLST size*;type*;modify*\r\n MLSD\r\n211 End');
        case 'EPSV': {
          const data = createServer().listen(0, '127.0.0.1');
          await once(data, 'listening');
          const address = data.address();
          assert(address && typeof address === 'object');
          transfer = once(data, 'connection').then(([connection]) => { data.close(); return connection; });
          return reply(`229 Entering Extended Passive Mode (|||${address.port}|)`);
        }
        case 'MLSD': {
          const stream = await transfer;
          reply('150 List');
          stream.end(arg === '/' ? 'type=dir;size=0; USB Disk\r\n' :
            [...files].map(([file, bytes]) => `type=file;size=${bytes.length}; ${file}\r\n`).join(''));
          return reply('226 Done');
        }
        case 'STOR': {
          const stream = await transfer;
          assert(name.endsWith('.part'));
          if (cancel) {
            cancel.abort();
            stream.destroy();
            return;
          }
          reply('150 Send');
          const chunks = [];
          for await (const chunk of stream) chunks.push(chunk);
          files.set(name, Buffer.concat(chunks).subarray(truncate ? 1 : 0));
          return reply('226 Done');
        }
        case 'SIZE': return reply('213 ' + files.get(name)?.length);
        case 'RNFR': from = name; return reply('350 Ready');
        case 'RNTO':
          if (rejectRename && from.endsWith('.part')) return reply('450 Failed');
          files.set(name, files.get(from)!);
          files.delete(from);
          return reply('250 OK');
        case 'DELE': files.delete(name); return reply('250 OK');
        case 'QUIT': return socket.end();
        default: return reply('200 OK');
      }
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert(address && typeof address === 'object');
  const storage = new UltimateStorage('127.0.0.1', 'test', address.port);
  assert.deepEqual(await storage.list('/'), [{ name: 'USB Disk', directory: true, size: 0 }]);
  const progress: number[] = [];
  const upload = (overwrite: boolean) => storage.upload(folder, 'Demo.prg', Buffer.from('new'), overwrite,
    (cancel ?? new AbortController()).signal, n => progress.push(n));
  await assert.rejects(upload(false), /exists/);
  assert(!commands.includes('STOR'));
  truncate = true;
  await assert.rejects(upload(true), /Incomplete/);
  truncate = false;
  rejectRename = true;
  await assert.rejects(upload(true), /FTP error 450/);
  assert.deepEqual([...files], [['Demo.prg', Buffer.from('old')]]);
  rejectRename = false;
  await upload(true);
  assert(progress.includes(3));
  assert.deepEqual([...files], [['Demo.prg', Buffer.from('new')]]);
  cancel = new AbortController();
  await assert.rejects(upload(true), /cancelled/);
  assert.deepEqual([...files], [['Demo.prg', Buffer.from('new')]]);
});
