import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ViceFrameQueue } from '../browser/vice-frame-queue';

function renderer() {
  let callback: FrameRequestCallback | undefined;
  const frames: number[] = [];
  const queue = new ViceFrameQueue<number>({
    requestAnimationFrame(next) {
      assert.equal(callback, undefined);
      callback = next;
      return 0;
    },
    cancelAnimationFrame(id) {
      assert.equal(id, 0);
      callback = undefined;
    }
  }, frame => frames.push(frame));
  return { queue, frames, repaint() {
    const next = callback;
    callback = undefined;
    next?.(0);
  }};
}

test('PAL bursts survive a 60 Hz repaint schedule without delaying isolated frames', () => {
  const { queue, frames, repaint } = renderer();
  let sent = 0;
  for (let second = 0; second < 4; second++) {
    for (const count of [1, 2, 0, 1, 1, 0]) {
      for (let i = 0; i < count; i++) {
        queue.push(++sent);
      }
      repaint();
    }
  }
  assert.deepEqual(frames, Array.from({ length: sent }, (_, i) => i + 1));
});

test('a stall keeps only the latest pair and closing discards pending and late frames', () => {
  const { queue, frames, repaint } = renderer();
  for (let id = 1; id <= 100; id++) {
    queue.push(id);
  }
  repaint();
  repaint();
  repaint();
  assert.deepEqual(frames, [99, 100]);
  queue.push(101);
  queue.close();
  queue.push(102);
  repaint();
  assert.deepEqual(frames, [99, 100]);
});
