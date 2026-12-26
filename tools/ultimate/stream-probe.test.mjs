import assert from 'node:assert/strict';
import test from 'node:test';
import { meter } from './stream-probe.mjs';

test('audio sequence wraps and late packets do not conceal gaps', () => {
  const audio = meter('audio', 100);
  for (const [sequence, ms] of [[65535, 102], [0, 106], [2, 114], [1, 115], [2, 116], [3, 118]]) {
    const packet = Buffer.alloc(770);
    packet.writeUInt16LE(sequence);
    audio.receive(packet, ms);
  }
  audio.receive(Buffer.alloc(1), 120);
  assert.deepEqual(audio.report(), { packets: 4, missing: 1, late: 2, invalid: 1, startupMarkers: 0, maxGapMs: 8, firstArrivalMs: 2 });
});

for (const height of [240, 272]) {
  test(`video recovers at the next complete ${height}-line frame after packet loss`, () => {
    const video = meter('video', 0);
    let seq = 0;
    for (let frame = 0; frame < 3; frame++) {
      for (let line = 0; line < height; line += 4) {
        const packet = Buffer.alloc(780);
        packet.writeUInt16LE(seq++);
        packet.writeUInt16LE(frame, 2);
        packet.writeUInt16LE(line + (line + 4 === height ? 0x8000 : 0), 4);
        packet.writeUInt16LE(384, 6);
        packet[8] = packet[9] = 4;
        if ((frame === 0 && line === 8) || (frame === 1 && line === height - 4)) continue;
        video.receive(packet, seq);
      }
    }
    const result = video.report();
    assert.equal(result.frames, 1);
    assert.equal(result.height, height);
    assert.equal(result.incomplete, 2);
    assert.equal(result.missing, 2);
  });
}

test('C64U startup markers and repeated initial video headers do not inflate loss', () => {
  const video = meter('video', 0);
  video.receive(Buffer.alloc(2), 8);
  const packet = Buffer.alloc(780);
  packet.writeUInt16LE(384, 6);
  packet[8] = packet[9] = 4;
  packet.writeUInt16LE(51529);
  packet.writeUInt16LE(757, 2);
  video.receive(packet, 120);
  packet.fill(0, 0, 6);
  video.receive(packet, 121);
  video.receive(packet, 122);
  const report = video.report();
  assert.equal(report.missing, 0);
  assert.equal(report.firstArrivalMs, 120);
  assert.equal(report.startupMarkers, 1);
  assert.equal(report.zeroHeaders, 2);
  assert.equal(report.packets, 1);
});
