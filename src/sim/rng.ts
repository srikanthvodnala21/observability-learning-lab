/**
 * Seeded pseudo-random generator (mulberry32). Every simulation in the lab
 * is driven by a seed so that the same scenario always produces the same
 * telemetry – which makes the lessons, quizzes and incident labs reproducible.
 */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number) {
    return Math.floor(this.range(a, b + 1));
  }
  chance(p: number) {
    return this.next() < p;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
  /** standard normal via Box–Muller */
  normal() {
    const u = Math.max(1e-9, this.next());
    const v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  /**
   * Latency jitter: log-normal around `base` – right-skewed like real latency
   * distributions (most requests near the median, a long tail of slow ones).
   */
  latency(base: number, sigma = 0.25) {
    if (base <= 0) return 0;
    return base * Math.exp(sigma * this.normal() - (sigma * sigma) / 2);
  }
  hex(chars: number): string {
    let out = '';
    for (let i = 0; i < chars; i++) out += Math.floor(this.next() * 16).toString(16);
    // an all-zero ID is invalid in W3C Trace Context
    return /^0+$/.test(out) ? this.hex(chars) : out;
  }
  traceId() {
    return this.hex(32);
  }
  spanId() {
    return this.hex(16);
  }
}
