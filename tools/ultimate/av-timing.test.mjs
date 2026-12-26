import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from './av-timing.mjs';

const header = 'directVideoMs,directAudioMs,monitorVideoMs,monitorAudioMs';
function windowRows(start, audioLag) {
  return Array.from({ length: 30 }, (_, i) => {
    const time = start + 1000 * i;
    return [time, time + 3, time + 70, time + 3 + (i === 29 ? 10 : audioLag)].join(',');
  });
}

test('measures signed worst case, baseline-corrected skew and ten-minute drift', () => {
  const result = analyze([header, ...windowRows(0, 72), ...windowRows(600000, 80)].join('\r\n'));
  assert.deepEqual(result.startup.monitorAudioMinusVideo, { median: 5, worst: -57 });
  assert.deepEqual(result.startup.addedSkew, { median: 2, worst: -60 });
  assert.equal(result.afterTenMinutes.videoLag.median, 70);
  assert.equal(result.afterTenMinutes.audioLag.median, 80);
  assert.equal(result.drift.addedSkew, 8);
  assert.equal(result.drift.videoLag, 0);
});

test('rejects incomplete windows, missing detections and out-of-order events', () => {
  const rows = [header, ...windowRows(0, 40)];
  assert.throws(() => analyze([...rows, ...windowRows(599999, 40)].join('\n')), /30 matched/);
  for (const line of ['30000,,30100,30110', '30000,30000,NaN,30110', rows.at(-1)]) {
    assert.throws(() => analyze([...rows, line].join('\n')), /line 32/);
  }
});
