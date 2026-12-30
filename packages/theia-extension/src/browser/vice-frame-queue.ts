// PAL frames may arrive in pairs between browser repaints. Keep the pair
// in order, but bound latency when the renderer stalls or VICE is in warp.
export class ViceFrameQueue<T> {
  private readonly pending: T[] = [];
  private request?: number;
  private closed = false;

  constructor(
    private readonly clock: AnimationFrameProvider,
    private readonly display: (frame: T) => void
  ) {}

  push(frame: T): void {
    if (this.closed) {
      return;
    }
    if (this.pending.length === 2) {
      this.pending.shift();
    }
    this.pending.push(frame);
    if (this.request === undefined) {
      this.request = this.clock.requestAnimationFrame(this.flush);
    }
  }

  close(): void {
    this.closed = true;
    this.pending.length = 0;
    if (this.request !== undefined) {
      this.clock.cancelAnimationFrame(this.request);
      this.request = undefined;
    }
  }

  private readonly flush = (): void => {
    const frame = this.pending.shift()!;
    this.request = this.pending.length ? this.clock.requestAnimationFrame(this.flush) : undefined;
    this.display(frame);
  };
}
