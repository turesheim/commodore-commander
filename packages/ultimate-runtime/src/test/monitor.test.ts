import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MonitorBuffer } from '../monitor';

function sendFrame(buffer: MonitorBuffer, id: number, height: number, skip?: number): void {
  for (let row = 0; row < height; row += 4) {
    if (row === skip) continue;
    const packet = Buffer.alloc(780);
    packet.writeUInt16LE(id, 2);
    packet.writeUInt16LE(row | (row + 4 === height ? 0x8000 : 0), 4);
    packet.writeUInt16LE(384, 6);
    packet[8] = packet[9] = 4;
    packet.fill(id & 255, 12);
    buffer.video(packet);
  }
}

test('only complete PAL and NTSC frames reach the renderer and slow readers get the latest', () => {
  const buffer = new MonitorBuffer();
  assert.equal(buffer.video(Buffer.alloc(2)), false);
  sendFrame(buffer, 65535, 272, 16);
  assert.equal(buffer.take(), undefined);
  sendFrame(buffer, 0, 272);
  sendFrame(buffer, 1, 240);
  const frame = buffer.take()!;
  assert.equal(frame.dropped, 2);
  assert.equal(frame.pixels.length, 240 * 192);
  assert.ok(frame.pixels.every(value => value === 1));
  assert.equal(buffer.take(), undefined);
});

test('stereo queue wraps, fills lost packets with silence, ignores late packets and stays bounded', () => {
  const buffer = new MonitorBuffer();
  function send(id: number) {
    const packet = Buffer.alloc(770, 7);
    packet.writeUInt16LE(id);
    return buffer.audio(packet);
  }
  send(65535);
  send(1);
  assert.equal(send(0), false);
  sendFrame(buffer, 0, 272);
  const audio = buffer.take()!.audio;
  assert.equal(audio.length, 3 * 768);
  assert.equal(audio[0], 7);
  assert.ok(audio.slice(768, 1536).every(value => value === 0));
  send(10000);
  sendFrame(buffer, 1, 272);
  assert.equal(buffer.take()!.audio.length, 25 * 768);
});
