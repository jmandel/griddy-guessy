// The connection to the server: opens, notices when it has died, and comes
// back by itself. The game's state is whatever view arrived last.
import type { View } from '../core/game.ts';
import { predict } from '../core/predict.ts';
import { CLOSED_IDLE, CLOSED_LEFT, type Sent, type ToServer } from '../core/protocol.ts';

/** 'cut off' only once it has lasted a few seconds: a blip isn't worth a word. */
export type LinkStatus = 'fine' | 'cut off' | 'paused';

export type Guessed = Extract<ToServer, { type: 'guess' }>;

interface Options {
  url: string;
  token: string;
  name: string;
  /** The first grid's size, when creating a room. */
  size?: number;
  /** `sending`: a guess on its way, whose result is not known yet. */
  onView(view: View, sending: Guessed | null): void;
  onRefused(why: string): void;
  onStatus(status: LinkStatus): void;
  /** The player left for good, here or in another tab. */
  onLeft(): void;
}

const CUT_OFF_AFTER = 4000, PING_EVERY = 10_000, SILENT_AFTER = 8000, FRESH_FOR = 5000;

/** Give up this device's place in a room, whether or not the room is open. */
export function leaveForGood(url: string, token: string): Promise<void> {
  return new Promise((done, failed) => {
    const ws = new WebSocket(url);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'leave', token } satisfies ToServer));
    ws.onclose = (e) => (e.code === CLOSED_LEFT ? done() : failed(new Error('not connected')));
  });
}

/** A connection opened before it is needed: opening one takes several trips,
 *  and may have to wake the server. */
let early: WebSocket | null = null;
export function connectEarly(url: string) {
  if (early?.url === url && early.readyState <= WebSocket.OPEN) return;
  early?.close();
  early = new WebSocket(url);
}
function takeEarly(url: string) {
  const ws = early;
  early = null;
  if (ws?.url === url && ws.readyState <= WebSocket.OPEN) return ws;
  ws?.close();
}

export class Link {
  name: string;
  private ws: WebSocket | null = null;
  private view: View | null = null;
  /** Moves the server hasn't dealt with yet, shown as if it had. */
  private moves: { n: number; m: ToServer }[] = [];
  private sent = 0;
  private tries = 0;
  private retry = 0;
  private overdue = 0;
  private heardAt = 0;
  private cutOff = 0;
  private paused = false;
  private ended = false;
  private pinger = 0;

  constructor(private o: Options) {
    this.name = o.name;
    this.pinger = setInterval(() => this.check(), PING_EVERY) as unknown as number;
    document.addEventListener('visibilitychange', this.wake);
    addEventListener('online', this.wake);
    addEventListener('pointerdown', this.wake);
    // A page kept for the Back button must not keep its player in the room.
    addEventListener('pagehide', this.hide);
    addEventListener('pageshow', this.wake);
    this.open();
  }

  send(m: ToServer) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(m));
      this.moves.push({ n: ++this.sent, m });
      this.show();
    } else this.o.onRefused('You are not connected right now. Try again in a moment.');
  }

  private show() {
    if (!this.view) return;
    const sending = this.moves.findLast(({ m }) => m.type === 'guess')?.m as Guessed | undefined;
    this.o.onView(this.moves.reduce((v, { m }) => predict(v, m), this.view), sending ?? null);
  }

  rename(name: string) {
    this.name = name;
    if (this.ws?.readyState === WebSocket.OPEN) this.hello();
  }

  /** Go elsewhere. The player keeps their place in the room. */
  close() {
    this.ended = true;
    clearInterval(this.pinger);
    clearTimeout(this.retry); clearTimeout(this.cutOff); clearTimeout(this.overdue);
    document.removeEventListener('visibilitychange', this.wake);
    removeEventListener('online', this.wake);
    removeEventListener('pointerdown', this.wake);
    removeEventListener('pagehide', this.hide);
    removeEventListener('pageshow', this.wake);
    this.ws?.close();
  }

  private hello() { this.ws!.send(JSON.stringify({ type: 'hello', token: this.o.token, name: this.name, size: this.o.size } satisfies ToServer)); }

  private open() {
    clearTimeout(this.retry);
    const ws = this.ws = takeEarly(this.o.url) ?? new WebSocket(this.o.url);
    this.moves = [];
    this.sent = 0;
    // A connection that never opens counts as dead too.
    this.expectAnswer();
    if (ws.readyState === WebSocket.OPEN) this.hello();
    else ws.onopen = () => this.hello();
    ws.onmessage = ({ data }) => {
      if (ws !== this.ws) return;
      clearTimeout(this.overdue); this.overdue = 0;
      this.heardAt = performance.now();
      const m: Sent = JSON.parse(data);
      this.moves = this.moves.filter(({ n }) => n > m.done);
      if (m.type === 'view') {
        this.view = m.view;
        this.tries = 0;
        clearTimeout(this.cutOff); this.cutOff = 0;
        this.o.onStatus('fine');
      }
      if (m.type !== 'pong') this.show();
      if (m.type === 'refused') this.o.onRefused(m.why);
    };
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      if (e.code === CLOSED_LEFT) { this.close(); return this.o.onLeft(); }
      this.lost(e.code === CLOSED_IDLE);
    };
  }

  private lost(idle = false) {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    clearTimeout(this.overdue); this.overdue = 0;
    if (this.ended) return;
    if (idle) { this.paused = true; return this.o.onStatus('paused'); }
    this.cutOff ||= setTimeout(() => this.o.onStatus('cut off'), CUT_OFF_AFTER) as unknown as number;
    this.retry = setTimeout(() => this.open(), Math.min(5000, 300 * 2 ** this.tries++)) as unknown as number;
  }

  private check() {
    if (document.visibilityState !== 'visible' || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'ping' } satisfies ToServer));
    this.expectAnswer();
  }

  private expectAnswer() { this.overdue ||= setTimeout(() => { this.overdue = 0; this.lost(); }, SILENT_AFTER) as unknown as number; }

  private hide = () => { const ws = this.ws; this.ws = null; clearTimeout(this.retry); clearTimeout(this.overdue); this.overdue = 0; ws?.close(); };

  /** Someone is here again: don't wait for the next retry, and make sure a
   *  connection that looks open still is. */
  private wake = () => {
    if (document.visibilityState !== 'visible') return;
    if (this.paused || !this.ws) { this.paused = false; this.tries = 0; this.open(); }
    else if (performance.now() - this.heardAt > FRESH_FOR && !this.overdue) this.check();
  };
}
