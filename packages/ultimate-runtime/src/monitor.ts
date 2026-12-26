import { createSocket, type Socket } from 'node:dgram';
import { once } from 'node:events';
import { lookup } from 'node:dns/promises';
import type { UltimateClient } from './index';

export interface MonitorFrame {
  pixels: Uint8Array;
  audio: Uint8Array;
  dropped: number;
}

// A slow renderer can hold at most one complete frame and 100 ms of sound.
export class MonitorBuffer {
  private frame?: number;
  private rows = 0;
  private pixels = new Uint8Array(384 * 272 / 2);
  private ready?: Uint8Array;
  private sound: Buffer[] = [];
  private sequence?: number;
  private dropped = 0;

  video(packet: Buffer): boolean {
    if (packet.length !== 780 || packet.readUInt16LE(6) !== 384 ||
        packet[8] !== 4 || packet[9] !== 4 || packet.readUInt16LE(10)) return false;
    const frame = packet.readUInt16LE(2);
    const line = packet.readUInt16LE(4);
    const row = line & 0x7fff;
    if (row === 0) {
      if (this.rows) this.dropped++;
      this.frame = frame;
      this.rows = 0;
    }
    if (frame !== this.frame || row !== this.rows || row > 268) return false;
    this.pixels.set(packet.subarray(12), row * 192);
    this.rows += 4;
    if (!(line & 0x8000) || (this.rows !== 272 && this.rows !== 240)) return false;
    if (this.ready) this.dropped++;
    this.ready = this.pixels.slice(0, this.rows * 192);
    this.rows = 0;
    this.frame = undefined;
    return true;
  }

  audio(packet: Buffer): boolean {
    if (packet.length !== 770) return false;
    const sequence = packet.readUInt16LE(0);
    const delta = this.sequence === undefined ? 1 : (sequence - this.sequence) & 0xffff;
    if (!delta || delta >= 0x8000) return false;
    this.sequence = sequence;
    for (let i = 1; i < Math.min(delta, 25); i++) this.sound.push(Buffer.alloc(768));
    this.sound.push(packet.subarray(2));
    if (this.sound.length > 25) this.sound.splice(0, this.sound.length - 25);
    return true;
  }

  take(): MonitorFrame | undefined {
    if (!this.ready) return;
    const result = { pixels: this.ready, audio: new Uint8Array(Buffer.concat(this.sound)), dropped: this.dropped };
    this.ready = undefined;
    this.sound = [];
    return result;
  }
}

export class UltimateMonitor {
  private readonly sockets: Socket[] = [];
  private readonly buffer = new MonitorBuffer();
  private readonly started: ('video' | 'audio')[] = [];
  private waiting?: (value?: MonitorFrame) => void;
  private timer?: NodeJS.Timeout;
  private lastRead = 0;
  private lastAudio = 0;
  private lastVideo = 0;
  private failure?: Error;
  private closing?: Promise<void>;

  constructor(private readonly client: Pick<UltimateClient, 'stream'>) {}

  async start(host: string, expired: () => void): Promise<void> {
    const { address } = await lookup(new URL('http://' + host).hostname, { family: 4 });
    const route = createSocket('udp4');
    let local: string;
    try {
      route.connect(11000, address);
      await once(route, 'connect');
      local = route.address().address;
    } finally {
      route.close();
    }
    for (const kind of ['video', 'audio'] as const) {
      const socket = createSocket('udp4');
      this.sockets.push(socket);
      socket.on('message', (packet, source) => {
        if (source.address !== address || !this.buffer[kind](packet)) return;
        if (kind === 'audio') this.lastAudio = Date.now();
        else {
          this.lastVideo = Date.now();
          if (this.waiting) this.waiting(this.buffer.take());
        }
      });
      socket.bind(kind === 'video' ? 11000 : 11001, local);
      await once(socket, 'listening');
      socket.on('error', error => { this.failure = error; });
    }
    for (const kind of ['video', 'audio'] as const) {
      await this.client.stream(kind, local);
      this.started.push(kind);
    }
    this.lastRead = this.lastAudio = this.lastVideo = Date.now();
    this.timer = setInterval(() => {
      if (this.failure || Date.now() - Math.min(this.lastRead, this.lastAudio, this.lastVideo) > 3000) expired();
    }, 500);
  }

  async read(): Promise<MonitorFrame | undefined> {
    if (this.waiting) throw new Error('Monitor read already pending.');
    if (this.closing) return;
    this.lastRead = Date.now();
    return this.buffer.take() ?? new Promise(resolve => {
      this.waiting = value => {
        this.waiting = undefined;
        resolve(value);
      };
    });
  }

  stop(): Promise<void> {
    return this.closing ??= this.cleanup();
  }

  private async cleanup(): Promise<void> {
    clearInterval(this.timer);
    for (const socket of this.sockets) socket.close();
    let failed = false;
    for (const kind of this.started.reverse()) {
      try { await this.client.stream(kind); }
      catch { failed = true; }
    }
    this.waiting?.();
    if (failed) throw new Error('Could not confirm stream shutdown. Check the Ultimate directly.');
  }
}
