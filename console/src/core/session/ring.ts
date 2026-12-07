// Fixed-capacity ring buffer for packet history. Oldest rows fall off the back.
export class Ring<T> {
  private buf: T[] = [];
  private start = 0;
  constructor(readonly cap: number) {}

  push(v: T): void {
    if (this.buf.length < this.cap) {
      this.buf.push(v);
    } else {
      this.buf[this.start] = v;
      this.start = (this.start + 1) % this.cap;
    }
  }

  // Newest last.
  toArray(): T[] {
    if (this.buf.length < this.cap) return this.buf.slice();
    return [...this.buf.slice(this.start), ...this.buf.slice(0, this.start)];
  }

  get length(): number {
    return this.buf.length;
  }

  clear(): void {
    this.buf = [];
    this.start = 0;
  }
}
