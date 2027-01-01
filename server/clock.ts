/** Where the server gets the time, so tests can choose it. */
export interface Clock {
  now(): number;
  /** Call `f` after `ms`; returns how to cancel that. */
  after(ms: number, f: () => void): () => void;
}

// (Longer timers would overflow; whoever set one checks again when it fires.)
const LONGEST = 2 ** 31 - 1;

export const realClock: Clock = {
  now: Date.now,
  after(ms, f) { const t = setTimeout(f, Math.min(ms, LONGEST)); return () => clearTimeout(t); },
};

/** A clock that moves only when told to. */
export class TestClock implements Clock {
  private time = 1_000_000;
  private timers = new Set<{ at: number; f: () => void }>();
  now() { return this.time; }
  after(ms: number, f: () => void) { const t = { at: this.time + ms, f }; this.timers.add(t); return () => { this.timers.delete(t); }; }
  /** Let `ms` go by, calling everything due on the way, in order. */
  advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      const next = [...this.timers].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers.delete(next);
      this.time = Math.max(this.time, next.at);
      next.f();
    }
    this.time = end;
  }
}
