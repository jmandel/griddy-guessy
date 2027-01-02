// The connection to the server: opens, notices when it has died, and comes
// back by itself. The game's state is whatever view arrived last.
import type { Square, View } from '../core/game.ts';
import { predict } from '../core/predict.ts';
import { CLOSED_IDLE, VERSION, type Sent, type ToServer } from '../core/protocol.ts';

/** 'cut off' only once it has lasted a few seconds: a blip isn't worth a word. */
export type LinkStatus = 'fine' | 'cut off' | 'paused';

export interface Guessed { square: Square; word: string }

interface Options {
  url: string;
  token: string;
  name: string;
  /** The first grid's size, when creating a room. */
  size?: number;
  /** `sending`: a guess on its way, whose result is not known yet. */
  onView(view: View, sending: Guessed | null): void;
  onRefused(why: string): void;
  /** Someone in the room has this name already: ask if it is them. */
  onTaken(name: string): void;
  onStatus(status: LinkStatus): void;
  /** The player left for good, here or in another tab. */
  onLeft(): void;
  /** The server has moved on from this version of the page. */
  onOutdated(): void;
}

const UNTOUCHED = 10 * 60_000, CUT_OFF_AFTER = 4000, PING_EVERY = 10_000, SILENT_AFTER = 8000, FRESH_FOR = 5000, MOVE_ANSWERED_IN = 4000;
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'scroll'];

/** The open room's connection, by address. */
const live = new Map<string, Link>();

/** Rooms being left, by address, so that joining one again waits its turn. */
const leaving = new Map<string, Promise<boolean>>();

/** Give up this device's place in a room, whether or not the room is open.
 *  Nobody need wait for this: it resolves to whether the server was told. */
export function leaveForGood(url: string, token: string): Promise<boolean> {
  const known = leaving.get(url);
  if (known) return known;
  const told = new Promise<boolean>((done) => {
    const ws = live.get(url)?.handOver() ?? takeEarly(url) ?? new WebSocket(url);
    const say = () => ws.send(JSON.stringify({ type: 'leave', token } satisfies ToServer));
    if (ws.readyState === WebSocket.OPEN) say(); else ws.onopen = say;
    ws.onmessage = ({ data }) => { if ((JSON.parse(data) as Sent).type === 'left') done(true); };
    ws.onclose = () => done(false);
    setTimeout(() => { done(false); ws.close(); }, 15_000);
  }).finally(() => leaving.delete(url));
  leaving.set(url, told);
  return told;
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
  private moves: { n: number; m: ToServer }[] = []; // (0 is not sent yet)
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
    live.set(o.url, this);
    this.name = o.name;
    this.pinger = setInterval(() => this.check(), PING_EVERY) as unknown as number;
    document.addEventListener('visibilitychange', this.wake);
    addEventListener('online', this.wake);
    addEventListener('pointerdown', this.wake);
    // A page kept for the Back button must not keep its player in the room.
    addEventListener('pagehide', this.hide);
    addEventListener('pageshow', this.wake);
    document.addEventListener('visibilitychange', this.look);
    for (const e of TOUCHES) addEventListener(e, this.touched, { passive: true });
    this.open();
  }

  /** Make a move. If the connection is gone, or goes before the answer comes,
   *  it is made again on the next one. Every move says what it is about (which
   *  clue, which square), so one that did arrive can't count twice. */
  send(m: ToServer) {
    this.moves.push({ n: 0, m });
    if (this.ws?.readyState === WebSocket.OPEN && this.greeted) this.pass(this.moves.at(-1)!);
    this.show();
  }
  private pass(move: { n: number; m: ToServer }) {
    move.n = ++this.sent;
    this.ws!.send(JSON.stringify(move.m));
    this.expectAnswer(MOVE_ANSWERED_IN);
  }
  /** Whether this connection has said who we are. */
  private greeted = false;

  /** Stop, and let someone else finish with the connection. */
  handOver(): WebSocket | null {
    const ws = this.ws?.readyState === WebSocket.OPEN ? this.ws : null;
    if (ws) this.ws = null;
    this.close();
    return ws;
  }

  private show() {
    if (!this.view) return;
    const { clue } = this.view, guess = this.moves.map(({ m }) => m).findLast((m) => m.type === 'guess');
    this.o.onView(this.moves.reduce((v, { m }) => predict(v, m), this.view), guess && clue?.id === guess.clue ? { square: guess.square, word: clue.word } : null);
  }

  /** Once in the room: now, or when the first view comes. */
  whenIn(f: () => void) { if (this.view) f(); else this.onceIn = f; }
  private onceIn: (() => void) | null = null;

  /** Say something that isn't a move. */
  tell(m: Extract<ToServer, { type: 'looking' | 'notify' }>) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  // Is the room in front of someone? For notifications, nothing else.
  private touchedAt = performance.now();
  private looking = true;
  private look = () => {
    const now = document.visibilityState === 'visible' && performance.now() - this.touchedAt < UNTOUCHED;
    if (now !== this.looking) this.tell({ type: 'looking', on: this.looking = now });
  };
  private touched = () => { this.touchedAt = performance.now(); if (!this.looking) this.look(); };

  rename(name: string) {
    this.name = name;
    if (this.ws?.readyState === WebSocket.OPEN) this.hello();
  }

  /** Whoever has this name in the room already is the person here. */
  itsMe(name: string) { this.name = name; if (this.ws?.readyState === WebSocket.OPEN) this.hello(true); }

  /** Go elsewhere. The player keeps their place in the room. */
  close() {
    if (live.get(this.o.url) === this) live.delete(this.o.url);
    this.ended = true;
    clearInterval(this.pinger);
    clearTimeout(this.retry); clearTimeout(this.cutOff); clearTimeout(this.overdue);
    document.removeEventListener('visibilitychange', this.wake);
    removeEventListener('online', this.wake);
    removeEventListener('pointerdown', this.wake);
    removeEventListener('pagehide', this.hide);
    removeEventListener('pageshow', this.wake);
    document.removeEventListener('visibilitychange', this.look);
    for (const e of TOUCHES) removeEventListener(e, this.touched);
    this.ws?.close();
  }

  private hello(itsMe?: boolean) {
    this.ws!.send(JSON.stringify({ type: 'hello', version: VERSION, token: this.o.token, name: this.name, size: this.o.size, itsMe } satisfies ToServer));
    // (A page is taken to be looked at until it says otherwise.)
    this.looking = true;
    this.look();
    if (this.greeted) return;
    this.greeted = true;
    for (const move of this.moves) if (!move.n) this.pass(move);
  }

  private open() {
    clearTimeout(this.retry);
    const left = leaving.get(this.o.url);
    if (left) { void left.then(() => { if (!this.ended) this.open(); }); return; }
    const ws = this.ws = takeEarly(this.o.url) ?? new WebSocket(this.o.url);
    this.greeted = false;
    for (const move of this.moves) move.n = 0;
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
      if (m.type === 'left') { this.close(); return this.o.onLeft(); }
      if (m.type === 'reload') { this.close(); return this.o.onOutdated(); }
      this.moves = this.moves.filter(({ n }) => !n || n > m.done);
      if (m.type === 'view') {
        this.view = m.view;
        this.onceIn?.(); this.onceIn = null;
        this.tries = 0;
        clearTimeout(this.cutOff); this.cutOff = 0;
        this.o.onStatus('fine');
      }
      if (this.moves.some(({ n }) => n)) this.expectAnswer(MOVE_ANSWERED_IN);
      if (m.type !== 'pong') this.show();
      if (m.type === 'refused') this.o.onRefused(m.why);
      if (m.type === 'taken') this.o.onTaken(m.name);
    };
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      this.lost(e.code === CLOSED_IDLE);
    };
  }

  private lost(idle = false) {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    clearTimeout(this.overdue); this.overdue = 0;
    if (this.ended) return;
    // (In the background it comes back by itself when looked at, so there is nothing to say.)
    if (idle) { this.paused = true; if (document.visibilityState === 'visible') this.o.onStatus('paused'); return; }
    this.cutOff ||= setTimeout(() => this.o.onStatus('cut off'), CUT_OFF_AFTER) as unknown as number;
    this.retry = setTimeout(() => this.open(), Math.min(5000, 300 * 2 ** this.tries++)) as unknown as number;
  }

  private check() {
    this.look();
    if (document.visibilityState !== 'visible' || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'ping' } satisfies ToServer));
    this.expectAnswer();
  }

  private expectAnswer(within = SILENT_AFTER) { this.overdue ||= setTimeout(() => { this.overdue = 0; this.lost(); }, within) as unknown as number; }

  private hide = () => { const ws = this.ws; this.ws = null; clearTimeout(this.retry); clearTimeout(this.overdue); this.overdue = 0; ws?.close(); };

  /** Someone is here again: don't wait for the next retry, and make sure a
   *  connection that looks open still is. */
  private wake = () => {
    if (document.visibilityState !== 'visible') return;
    if (this.paused || !this.ws) {
      // (It is back in a moment: say so only if it isn't.)
      if (this.paused) { this.o.onStatus('fine'); this.cutOff ||= setTimeout(() => this.o.onStatus('cut off'), CUT_OFF_AFTER) as unknown as number; }
      this.paused = false; this.tries = 0; this.open();
    }
    else if (performance.now() - this.heardAt > FRESH_FOR && !this.overdue) this.check();
  };
}
