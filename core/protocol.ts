// What the page and the server say to each other, as JSON over a WebSocket
// at /play?room=<name>. The first message must be a hello.

import type { Square, View } from './game.ts';

export type ToServer =
  /** `token` is this device's secret: it is how the same player comes back. */
  | { type: 'hello'; token: string; name: string }
  | { type: 'leave' }
  | { type: 'clue'; square: Square; word: string }
  | { type: 'pick'; clue: number; square: Square | null }
  | { type: 'guess'; clue: number; word: string; square: Square }
  | { type: 'newGrid'; round: number; size: number }
  /** Is the connection alive? Answered with a pong. */
  | { type: 'ping' };

export type ToPage = { type: 'view'; view: View } | { type: 'refused'; why: string } | { type: 'pong' };

/** The server closed an idle connection: come back when someone is there. */
export const CLOSED_IDLE = 4000;

/** Room names as they appear in links: "Family Night" → "family-night". */
export const roomName = (text: string) =>
  text.normalize('NFKD').toLowerCase().replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const int = (x: unknown): x is number => Number.isSafeInteger(x);

/** A message from a page, or null if it isn't one. */
export function parseToServer(text: string): ToServer | null {
  let m: any;
  try { m = JSON.parse(text); } catch { return null; }
  switch (m?.type) {
    case 'hello': return str(m.token, 64) && m.token.length >= 16 && str(m.name, 200) ? { type: 'hello', token: m.token, name: m.name } : null;
    case 'leave': case 'ping': return { type: m.type };
    case 'clue': return int(m.square) && str(m.word, 200) ? { type: 'clue', square: m.square, word: m.word } : null;
    case 'pick': return int(m.clue) && (m.square === null || int(m.square)) ? { type: 'pick', clue: m.clue, square: m.square } : null;
    case 'guess': return int(m.clue) && str(m.word, 200) && int(m.square) ? { type: 'guess', clue: m.clue, word: m.word, square: m.square } : null;
    case 'newGrid': return int(m.round) && int(m.size) ? { type: 'newGrid', round: m.round, size: m.size } : null;
    default: return null;
  }
}
