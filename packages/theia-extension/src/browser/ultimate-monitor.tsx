import { machineButtonStyle, MachineViewLayout } from './machine-view-layout';
import * as React from 'react';
import type { MonitorFrame } from '@commodore-commander/ultimate-runtime';
import type { UltimateService } from '../common/ultimate-service';
import { C64_COLOR_PALETTE } from '../common/commodore-character-set-format';

const palette = C64_COLOR_PALETTE.map(color => parseInt(color.hex.slice(1), 16));

export function paint(image: ImageData, pixels: Uint8Array): void {
  let i = 0;
  for (const pair of pixels) {
    for (let shift = 0; shift <= 4; shift += 4) {
      const rgb = palette[(pair >> shift) & 15];
      image.data[i++] = rgb >> 16;
      image.data[i++] = (rgb >> 8) & 255;
      image.data[i++] = rgb & 255;
      image.data[i++] = 255;
    }
  }
}

// Keep the end of the first audio block ahead of the observed 58 ms
// scheduling stalls. A partial startup block can be as short as 4 ms.
const initialQueueSeconds = 0.075;
const minimumLeadSeconds = 0.010;

export class Presentation {
  private next = 0;
  private image?: ImageData;
  private pending: { time: number; pixels: Uint8Array }[] = [];
  private animation = 0;
  frames = 0;
  underruns = 0;

  private readonly output: GainNode;

  constructor(private canvas: CanvasRenderingContext2D, private audio: AudioContext, muted = false) {
    this.output = audio.createGain();
    this.output.gain.value = muted ? 0 : 1;
    this.output.connect(audio.destination);
  }

  setMuted(muted: boolean): void {
    // Fade queued and future samples together without interrupting the video clock.
    this.output.gain.setTargetAtTime(muted ? 0 : 1, this.audio.currentTime, 0.005);
  }

  enqueue({ pixels, audio }: MonitorFrame): void {
    const now = this.audio.currentTime;
    if (this.next - now > 0.1) return;
    if (audio.length) {
      const data = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
      const buffer = this.audio.createBuffer(2, audio.length / 4, pixels.length === 272 * 192 ? 47983 : 47940);
      for (let channel = 0; channel < 2; channel++) {
        const samples = buffer.getChannelData(channel);
        for (let i = 0; i < samples.length; i++) samples[i] = data.getInt16(i * 4 + channel * 2, true) / 32768;
      }
      const source = this.audio.createBufferSource();
      source.buffer = buffer;
      source.connect(this.output);
      if (!this.next || this.next < now) {
        if (this.next) this.underruns++;
        this.next = now + Math.max(minimumLeadSeconds, initialQueueSeconds - buffer.duration);
      }
      source.start(this.next);
      this.next += buffer.duration;
    }
    // Approximate the raster midpoint using the audio received with this frame.
    this.pending.push({ time: (this.next || now + initialQueueSeconds) - 0.010, pixels });
    if (this.pending.length > 8) this.pending.shift();
    if (!this.animation) this.animation = requestAnimationFrame(this.draw);
  }

  private draw = (): void => {
    let frame;
    while (this.pending.length && this.pending[0].time <= this.audio.currentTime) frame = this.pending.shift();
    if (frame) {
      const height = frame.pixels.length / 192;
      if (this.image?.height !== height) {
        this.canvas.canvas.height = height;
        this.image = this.canvas.createImageData(384, height);
      }
      paint(this.image, frame.pixels);
      this.canvas.putImageData(this.image, 0, 0);
      this.frames++;
    }
    this.animation = this.pending.length ? requestAnimationFrame(this.draw) : 0;
  };

  close(): void {
    cancelAnimationFrame(this.animation);
    void this.audio.close();
  }
}

interface Props {
  selector: React.ReactNode;
  service: Pick<UltimateService, 'startMonitor' | 'readMonitor' | 'stopMonitor'>;
  host: string;
  warn: (error: string) => void;
}

export function UltimateMonitorView({ selector, service, host, warn }: Props): React.ReactElement {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const current = React.useRef<{ presentation: Presentation; token?: string }>();
  const [state, setState] = React.useState<'idle' | 'starting' | 'live' | 'stopping'>('idle');
  const [muted, setMuted] = React.useState(false);
  const [fps, setFps] = React.useState<number>();
  const [status, setStatus] = React.useState('');

  function release(): void {
    const session = current.current;
    setStatus('');
    setFps(undefined);
    current.current = undefined;
    session?.presentation.close();
    if (session?.token) {
      setState('stopping');
      void service.stopMonitor(session.token).catch(error => warn(String(error))).finally(() => setState('idle'));
    } else setState('idle');
  }

  React.useEffect(() => {
    window.addEventListener('pagehide', release);
    return () => {
      window.removeEventListener('pagehide', release);
      release();
    };
  }, []);

  async function start(): Promise<void> {
    if (current.current) return;
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    setStatus('');
    setState('starting');
    try {
      const audio = new AudioContext({ latencyHint: 'interactive' });
      const presentation = new Presentation(context, audio, muted);
      const session = current.current = { presentation, token: undefined as string | undefined };
      await audio.resume();
      if (current.current !== session) return;
      const token = await service.startMonitor(host);
      if (current.current !== session) {
        await service.stopMonitor(token).catch(error => warn(String(error)));
        return;
      }
      session.token = token;
      let since = performance.now();
      setState('live');
      while (current.current === session) {
        const frame = await service.readMonitor(token);
        if (current.current !== session) break;
        if (!frame) throw new Error('Stream lost. Check the device and restart monitoring.');
        presentation.enqueue(frame);
        const elapsed = performance.now() - since;
        if (elapsed >= 1000) {
          setFps(presentation.frames * 1000 / elapsed);
          setStatus(`${frame.dropped} frames dropped · ${presentation.underruns} audio underruns`);
          presentation.frames = 0;
          since += elapsed;
        }
      }
    } catch (error) {
      release();
      setStatus(String(error));
    }
  }

  const controls = (
    <>
      <button style={machineButtonStyle} className="theia-button" disabled={state === 'starting' || state === 'stopping'}
        onClick={state === 'idle' ? start : release}>
        {{ idle: 'Start monitoring', starting: 'Connecting…', live: 'Stop monitoring', stopping: 'Stopping…' }[state]}
      </button>
      <button style={machineButtonStyle} className="theia-button secondary" aria-label="Mute monitor audio" aria-pressed={muted}
        title={muted ? 'Unmute monitor audio' : 'Mute monitor audio'}
        onClick={() => {
          current.current?.presentation.setMuted(!muted);
          setMuted(!muted);
        }}>
        <span aria-hidden="true" className={muted ? 'codicon codicon-mute' : 'codicon codicon-unmute'} />
        {muted ? ' Unmute' : ' Mute'}
      </button>
    </>
  );
  return (
    <MachineViewLayout selector={selector} controls={controls} fps={fps} details={<span role="status">{status}</span>}>
      {state === 'idle' && <p style={{ paddingInline: 10 }}>Monitor {host} on a trusted LAN. Starting video disables
        debug streaming and can redirect another receiver. Use a free device.</p>}
      <canvas width={384} height={272} ref={canvas} aria-label="C64 Ultimate video"
        style={{ display: state === 'live' ? 'block' : 'none', width: '100%', flex: '0 1 auto', minHeight: 0,
          objectFit: 'contain', objectPosition: 'center top', imageRendering: 'pixelated' }} />
    </MachineViewLayout>
  );
}
