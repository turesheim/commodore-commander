import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { isIPv4 } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// Measure packet headers only. Do not render, record payloads or control a device.
export function meter(kind, start) {
  let lastSequence, lastArrival, firstArrival, lastFrame;
  let packets = 0, missing = 0, late = 0, invalid = 0, maxGapMs = 0;
  let startupMarkers = 0, zeroHeaders = 0;
  let frames = 0, incomplete = 0, height;
  const lines = new Set();
  return {
    receive(packet, now) {
      const video = kind === 'video';
      // C64U firmware 1.2.1 sends a two-byte zero before the first media packet.
      if (!packets && packet.length === 2 && packet.readUInt16LE(0) === 0) {
        startupMarkers++;
        return;
      }
      if (packet.length !== (video ? 780 : 770) || (video && (
        packet.readUInt16LE(6) !== 384 || packet[8] !== 4 || packet[9] !== 4 ||
        packet.readUInt16LE(10) !== 0 || (packet.readUInt16LE(4) & 0x7fff) > 268 ||
        (packet[4] & 3) !== 0))) {
        invalid++;
        return;
      }
      const sequence = packet.readUInt16LE(0);
      // At shutdown the C64U can repeat the initial video header. A jump
      // from a high sequence number to zero otherwise resembles a huge gap.
      if (video && sequence === 0 && packet.readUInt32LE(2) === 0 &&
          lastFrame > 0 && lastFrame !== 0xffff) {
        zeroHeaders++;
        return;
      }
      if (lastSequence !== undefined) {
        const delta = (sequence - lastSequence) & 0xffff;
        if (delta === 0 || delta >= 0x8000) {
          late++;
          return;
        }
        missing += delta - 1;
        maxGapMs = Math.max(maxGapMs, now - lastArrival);
      }
      firstArrival ??= now;
      lastSequence = sequence;
      lastArrival = now;
      packets++;
      if (!video) return;
      const frame = packet.readUInt16LE(2);
      const line = packet.readUInt16LE(4);
      if (lastFrame !== frame && lines.size) {
        incomplete++;
        lines.clear();
      }
      lastFrame = frame;
      lines.add(line & 0x7fff);
      if (line & 0x8000) {
        const rows = (line & 0x7fff) + 4;
        if ((rows === 272 || rows === 240) && lines.size === rows / 4 &&
            Math.max(...lines) === rows - 4) {
          height = rows;
          frames++;
        } else incomplete++;
        lines.clear();
      }
    },
    report() {
      const result = { packets, missing, late, invalid, startupMarkers, maxGapMs,
        firstArrivalMs: firstArrival === undefined ? null : firstArrival - start };
      return kind === 'video' ? { ...result, frames, incomplete, height, zeroHeaders } : result;
    }
  };
}

async function run(local, device, duration = '15') {
  const seconds = Number(duration);
  if (!isIPv4(local) || !isIPv4(device) || !Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
    throw new Error('Usage: node tools/ultimate/stream-probe.mjs <local IPv4> <device IPv4> [seconds 1–300]');
  }
  const sockets = [];
  const done = new AbortController();
  const stop = () => done.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const start = performance.now();
    const cpu = process.cpuUsage();
    const meters = { video: meter('video', start), audio: meter('audio', start) };
    for (const [kind, port] of [['video', 11000], ['audio', 11001]]) {
      const socket = createSocket('udp4');
      sockets.push(socket);
      socket.on('message', (packet, remote) => {
        if (remote.address === device) meters[kind].receive(packet, performance.now());
      });
      socket.bind(port, local);
      await once(socket, 'listening');
      socket.on('error', error => done.abort(error));
    }
    console.error(`Listening on ${local} for ${device} for ${seconds}s. No device commands sent.`);
    try { await wait(seconds * 1000, undefined, { signal: done.signal }); }
    catch (error) { if (!done.signal.aborted) throw error; }
    if (done.signal.reason && done.signal.reason.name !== 'AbortError') throw done.signal.reason;
    const usage = process.cpuUsage(cpu);
    const elapsedMs = performance.now() - start;
    console.log(JSON.stringify({ elapsedMs, cpuPercentOfOneCore: (usage.user + usage.system) / (10 * elapsedMs),
      rssBytes: process.memoryUsage().rss, video: meters.video.report(), audio: meters.audio.report() }, null, 2));
  } finally {
    for (const socket of sockets) socket.close();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(...process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
