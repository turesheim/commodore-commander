import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paint, Presentation } from '../browser/ultimate-monitor';

test('the low nibble is the left pixel and both palette colors are opaque', () => {
  const image = { data: new Uint8ClampedArray(8) } as ImageData;
  paint(image, Uint8Array.of(0x10));
  assert.deepEqual([...image.data], [0, 0, 0, 255, 255, 255, 255, 255]);
});

test('interleaved signed stereo uses the PAL sample clock and a bounded initial delay', t => {
  const channels = [new Float32Array(2), new Float32Array(2)];
  let scheduled = 0;
  const audio = {
    currentTime: 1,
    createBuffer(count: number, length: number, rate: number) {
      assert.deepEqual([count, length, rate], [2, 2, 47983]);
      return { getChannelData: (n: number) => channels[n], duration: length / rate };
    },
    createBufferSource: () => ({ connect() {}, start(time: number) { scheduled = time; } })
  };
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  t.after(() => { globalThis.requestAnimationFrame = original; });
  const presentation = new Presentation({} as CanvasRenderingContext2D, audio as unknown as AudioContext);
  presentation.enqueue({ pixels: new Uint8Array(272 * 192), dropped: 0,
    audio: Uint8Array.of(0, 128, 0, 64, 0, 32, 0, 192) });
  assert.deepEqual([...channels[0]], [-1, 0.25]);
  assert.deepEqual([...channels[1]], [0.5, -0.5]);
  assert.equal(scheduled, 1.045);
});
