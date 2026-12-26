import assert from 'node:assert/strict';
import { createServer, RequestListener } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { deviceHost, sidSongs, UltimateClient } from '../index';

const program = Buffer.from([1, 8, 0, 255, 96]);

async function mock(listener: RequestListener, exercise: (host: string) => Promise<void>) {
  const server = createServer(listener).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    await exercise('127.0.0.1:' + address.port);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

test('connection checks are read-only and carry the configured password', async () => {
  const calls: string[] = [];
  await mock((req, res) => {
    calls.push(req.method + ' ' + req.url);
    assert.equal(req.headers['x-password'], 'secret');
    res.end(JSON.stringify(req.url === '/v1/version'
      ? { version: '0.1', errors: [] } : { product: 'Ultimate 64', firmware_version: '3.15', errors: [] }));
  }, async host => {
    assert.deepEqual(await new UltimateClient(host, 'secret').info(),
      { api: '0.1', product: 'Ultimate 64', firmware: '3.15' });
  });
  assert.deepEqual(calls, ['GET /v1/version', 'GET /v1/info']);
});

test('uploads one multipart PRG with its original bytes and load address', async () => {
  let calls = 0;
  await mock(async (req, res) => {
    calls++;
    assert.equal(req.headers['x-password'], undefined);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/runners:run_prg');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const form = await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': req.headers['content-type']! }
    }).formData();
    const file = form.get('file');
    assert(file && typeof file !== 'string');
    assert.equal(file.name, 'Demo.PRG');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), program);
    res.end('{"errors":[]}');
  }, async host => {
    const client = new UltimateClient(host);
    for (const bytes of [Buffer.alloc(2), Buffer.alloc(65539)]) {
      await assert.rejects(client.runPrg(bytes, 'Demo.PRG'), /Expected a PRG/);
    }
    await assert.rejects(client.runPrg(program, 'Demo.sid'), /Expected a PRG/);
    await client.runPrg(program, 'Demo.PRG');
  });
  assert.equal(calls, 1);
});

test('rejects credentials, paths and invalid ports in device addresses', () => {
  for (const host of ['', 'http://host', 'user@host', 'host/path', 'host:66000', 'host?arg', 'host#x']) {
    assert.throws(() => deviceHost(host), /hostname/);
  }
  assert.equal(deviceHost('Office.local:80'), 'office.local');
});

test('reports API, HTTP and authentication failures without following redirects', async () => {
  const cases: [number, string, RegExp][] = [
    [401, '', /Access denied/], [404, '', /Incompatible/], [500, '', /HTTP 500/],
    [307, '', /HTTP 307/], [200, 'bad json', /Invalid/], [200, '{}', /Invalid/],
    [200, '{"errors":["bad secret"]}', /bad \[redacted\]/]
  ];
  let calls = 0;
  await mock((req, res) => {
    const [code, body] = cases[calls++];
    res.writeHead(code, { Location: '/unexpected' });
    res.end(body);
  }, async host => {
    for (const [, , error] of cases) {
      await assert.rejects(new UltimateClient(host, 'secret').runPrg(program, 'x.prg'), error);
    }
  });
  assert.equal(calls, cases.length);
});

test('a stalled upload is ambiguous and never automatically repeated', async () => {
  let calls = 0;
  await mock(req => { calls++; req.resume(); }, async host => {
    await assert.rejects(new UltimateClient(host, undefined, 300).runPrg(program, 'x.prg'),
      /timed out.*unknown/);
  });
  assert.equal(calls, 1);
});

function sidFile() {
  const bytes = Buffer.alloc(130);
  bytes.write('PSID');
  bytes.writeUInt16BE(2, 4);
  bytes.writeUInt16BE(124, 6);
  bytes.writeUInt16BE(3, 14);
  bytes.writeUInt16BE(2, 16);
  return bytes;
}

test('SID playback omits the default song parameter and sends explicit one-based song numbers', async () => {
  const paths: string[] = [];
  const bytes = sidFile();
  assert.deepEqual(sidSongs(bytes), { count: 3, start: 2 });
  await mock(async (req, res) => {
    assert.equal(req.method, 'POST');
    paths.push(req.url!);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert(Buffer.concat(chunks).includes(bytes));
    res.end('{"errors":[]}');
  }, async host => {
    const client = new UltimateClient(host);
    await client.playSid(bytes, 'Music.sid');
    await client.playSid(bytes, 'Music.sid', 3);
    for (const song of [0, 1.5, 4]) {
      await assert.rejects(client.playSid(bytes, 'Music.sid', song), /Select a song/);
    }
    await assert.rejects(client.playSid(program, 'wrong.sid'), /PSID/);
  });
  assert.deepEqual(paths, ['/v1/runners:sidplay', '/v1/runners:sidplay?songnr=3']);
});

test('reads RSID headers and rejects truncated data or invalid defaults', () => {
  const bytes = sidFile();
  bytes.write('RSID');
  assert.equal(sidSongs(bytes).start, 2);
  assert.throws(() => sidSongs(bytes.subarray(0, 124)), /Invalid SID/);
  bytes.writeUInt16BE(4, 16);
  assert.throws(() => sidSongs(bytes), /Invalid SID/);
});
