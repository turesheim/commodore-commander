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
  const output = { connect() {}, gain: { value: 1 } };
  const audio = {
    createGain: () => output,
    currentTime: 1,
    createBuffer(count: number, length: number, rate: number) {
      assert.deepEqual([count, length, rate], [2, 2, 47983]);
      return { getChannelData: (n: number) => channels[n], duration: length / rate };
    },
    createBufferSource: () => ({ connect(node: unknown) { assert.equal(node, output); }, start(time: number) { scheduled = time; } })
  };
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  t.after(() => { globalThis.requestAnimationFrame = original; });
  const presentation = new Presentation({} as CanvasRenderingContext2D, audio as unknown as AudioContext);
  presentation.enqueue({ pixels: new Uint8Array(272 * 192), dropped: 0,
    audio: Uint8Array.of(0, 128, 0, 64, 0, 32, 0, 192) });
  assert.deepEqual([...channels[0]], [-1, 0.25]);
  assert.deepEqual([...channels[1]], [0.5, -0.5]);
  assert.ok(Math.abs(scheduled + 2 / 47983 - 1.075) < 1e-9);
});

test('monitor can start muted and toggle the shared output on the running audio clock', () => {
  const changes: number[][] = [];
  const gain = { value: 1, setTargetAtTime: (...args: number[]) => changes.push(args) };
  const audio = { currentTime: 2, createGain: () => ({ gain, connect() {} }) };
  const presentation = new Presentation({} as CanvasRenderingContext2D, audio as unknown as AudioContext, true);
  assert.equal(gain.value, 0);
  presentation.setMuted(false);
  audio.currentTime = 3;
  presentation.setMuted(true);
  assert.deepEqual(changes, [[1, 2, 0.005], [0, 3, 0.005]]);
});

test('partial startup and a delayed burst keep audio contiguous without counting silent video as an underrun', t => {
  const starts: number[] = [];
  const ends: number[] = [];
  const audio = {
    currentTime: 1,
    createGain: () => ({ connect() {}, gain: { value: 1 } }),
    createBuffer: (_: number, length: number, rate: number) => ({
      getChannelData: () => new Float32Array(length), duration: length / rate
    }),
    createBufferSource: () => ({
      buffer: { duration: 0 }, connect() {},
      start(time: number) { starts.push(time); ends.push(time + this.buffer.duration); }
    })
  };
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  t.after(() => { globalThis.requestAnimationFrame = original; });
  const presentation = new Presentation({} as CanvasRenderingContext2D, audio as unknown as AudioContext);
  function enqueue(ms: number, packets: number) {
    audio.currentTime = 1 + ms / 1000;
    presentation.enqueue({ pixels: new Uint8Array(272 * 192), audio: new Uint8Array(packets * 768), dropped: 0 });
  }
  enqueue(0, 0);
  enqueue(60, 0);
  enqueue(80, 1);
  assert.ok(Math.abs(ends[0] - 1.155) < 1e-9);
  enqueue(84, 5);
  // The hardware trace delivered 8 ms and 48 ms of audio in quick succession after a stall.
  enqueue(143, 2);
  enqueue(145, 12);
  assert.deepEqual(starts.slice(1), ends.slice(0, 3));
  assert.equal(presentation.underruns, 0);
  enqueue(270, 15);
  assert.equal(presentation.underruns, 1);
  assert.ok(Math.abs(ends[4] - 1.345) < 1e-9);
  enqueue(400, 25);
  assert.equal(presentation.underruns, 2);
  assert.ok(Math.abs(starts[5] - 1.410) < 1e-9);
});
