// Telling people who are away that a game needs them: there is a clue they
// could guess, or theirs has been guessed. Only those who asked, and only once
// nobody has had the room on a screen of theirs for a while.
//
// This is the one place that cares whether anyone is looking. The game's own
// idea of who is here is about connections, and doesn't depend on it.
import * as webpush from 'web-push';
import { label, type PlayerId, type State } from '../core/game.ts';
import type { Clock } from './clock.ts';

/** Not looked at for this long, a room is one you are away from. Shorter, and
 *  a table of people with their phones put down would buzz at every clue. */
export const AWAY_FOR = 2 * 60_000;
/** Undelivered for this long, it is no longer worth delivering (seconds). */
const WORTH_FOR = 3600;

export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }
export interface Message { title: string; body: string; room: string }
export interface Subscriptions {
  subscribe(room: string, player: PlayerId, s: Subscription): void;
  /** One device, or every device of theirs. */
  unsubscribe(room: string, player: PlayerId, endpoint?: string): void;
  /** The browser no longer takes messages here. */
  gone(endpoint: string): void;
  subscribers(room: string, player: PlayerId): Subscription[];
  /** Something kept under a name, made the first time. */
  keep(name: string, make: () => string): string;
}
export type Send = (to: Subscription, message: Message) => Promise<'sent' | 'gone' | 'failed'>;

/** The push services of the browsers there are. The address comes from a page,
 *  so without this the server could be made to call anything at all. */
const SERVICES = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function asSubscription(x: any): Subscription | null {
  const short = (v: unknown, n: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= n;
  if (!short(x?.endpoint, 1000) || !short(x.keys?.p256dh, 200) || !short(x.keys?.auth, 100)) return null;
  let url: URL;
  try { url = new URL(x.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || !SERVICES.some((s) => s.test(url.hostname))) return null;
  return { endpoint: x.endpoint, keys: { p256dh: x.keys.p256dh, auth: x.keys.auth } };
}

/** Sends with this server's own keys, made once and kept with the games. */
export function webPush(subs: Subscriptions, contact: string): { key: string; send: Send } {
  const keys = JSON.parse(subs.keep('push keys', () => JSON.stringify(webpush.generateVAPIDKeys()))) as webpush.VapidKeys;
  return {
    key: keys.publicKey,
    async send(to, message) {
      try {
        // (One waiting message for each room: a newer one takes its place.)
        const topic = new Bun.CryptoHasher('sha256').update(message.room).digest('base64url').slice(0, 32);
        const r = webpush.generateRequestDetails(to, JSON.stringify(message), { TTL: WORTH_FOR, urgency: 'high', topic, vapidDetails: { subject: contact, ...keys } });
        const res = await fetch(r.endpoint, { method: 'POST', headers: r.headers as Record<string, string>, body: new Uint8Array(r.body!), redirect: 'error', signal: AbortSignal.timeout(15_000) });
        if (res.status === 404 || res.status === 410) return 'gone';
        if (!res.ok) console.error(`notification: ${res.status} ${(await res.text()).slice(0, 200)}`);
        return res.ok ? 'sent' : 'failed';
      } catch (e) { console.error('notification:', e); return 'failed'; }
    },
  };
}

export class Notifier {
  /** What is waiting to be told, by room and player: the latest thing only. */
  private waiting = new Map<string, { cancel(): void; now(): void }>();
  constructor(private subs: Subscriptions, private send: Send, private clock: Clock) {}

  /** The game moved on. `lookedAt`: when a player last had the room on a
   *  screen, or 'now'. */
  moved(room: string, before: State, after: State, lookedAt: (id: PlayerId) => number | 'now') {
    const was = before.round === after.round ? before.clue : null, now = after.clue;
    if (was?.id === now?.id) return;
    // Whatever was waiting was about a clue that is no longer there.
    for (const id of Object.keys(after.players)) this.drop(room, id);
    if (now) {
      for (const id of Object.keys(after.players)) {
        if (id !== now.by && !now.knew.includes(id)) this.tell(room, id, lookedAt(id), { title: now.word, body: `${now.name}’s clue in ${room}. Where does it go?`, room });
      }
      return;
    }
    const g = after.guesses.at(-1);
    if (!was || g?.clue !== was.id || g.guesser === null || !after.players[was.by]) return;
    this.tell(room, was.by, lookedAt(was.by), { title: g.guess === g.square ? `“${g.word}” was guessed` : `“${g.word}” was missed`, body: `${g.guesser} said ${label(after, g.guess)} in ${room}. ${g.guess === g.square ? 'Right!' : `It was ${label(after, g.square)}.`}`, room });
  }

  /** They have the room on a screen: they can see for themselves. */
  looking(room: string, id: PlayerId) { this.drop(room, id); }

  private tell(room: string, id: PlayerId, looked: number | 'now', message: Message) {
    if (looked === 'now' || !this.subs.subscribers(room, id).length) return;
    const key = `${room}\n${id}`, wait = looked + AWAY_FOR - this.clock.now();
    const go = () => {
      this.waiting.delete(key);
      for (const to of this.subs.subscribers(room, id)) void this.send(to, message).then((r) => { if (r === 'gone') this.subs.gone(to.endpoint); });
    };
    if (wait <= 0) return go();
    const cancel = this.clock.after(wait, go);
    this.waiting.set(key, { cancel, now() { cancel(); go(); } });
  }
  /** Nobody is connected, so nobody can look first, and the machine may be put to
   *  sleep before the wait is over: tell them now. */
  hurry() { for (const go of [...this.waiting.values()]) go.now(); }
  private drop(room: string, id: PlayerId) {
    const key = `${room}\n${id}`;
    this.waiting.get(key)?.cancel();
    this.waiting.delete(key);
  }
}
