// The real server with real WebSockets: what the core can't show by itself.
import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { View } from '../core/game.ts';
import { CLOSED_IDLE, roomName, type ToPage, type ToServer } from '../core/protocol.ts';
import { serve, type Config } from './server.ts';
import { fileStore } from './store.ts';

const ORIGIN = 'https://example.org';
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

function start(more: Partial<Config> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'griddy-'));
  const run = () => serve({ port: 0, store: fileStore(dir), origins: [ORIGIN], ...more });
  let server = run();
  cleanup.push(() => rmSync(dir, { recursive: true }), () => server.stop());
  return { get port() { return server.port; }, dir, restart: async () => { await server.stop(); server = run(); } };
}

class Page {
  view: View | null = null;
  refused: string[] = [];
  closed: number | null = null;
  ws: WebSocket;
  constructor(port: number, readonly name: string, room = 'den', token = `token-of-${name}-0123456789`, origin = ORIGIN) {
    this.ws = new WebSocket(`ws://localhost:${port}/play?room=${room}`, { headers: { origin } } as any);
    this.ws.onopen = () => this.say({ type: 'hello', token, name });
    this.ws.onmessage = ({ data }) => {
      const m: ToPage = JSON.parse(data);
      if (m.type === 'view') this.view = m.view;
      if (m.type === 'refused') this.refused.push(m.why);
    };
    this.ws.onclose = (e) => { this.closed = e.code; };
    cleanup.push(() => this.ws.close());
  }
  clue(word: string) { this.say({ type: 'clue', word, square: this.view!.me.square! }); }
  say(m: ToServer) { this.ws.send(JSON.stringify(m)); }
}
async function until<T>(what: () => T): Promise<NonNullable<T>> {
  for (let i = 0; i < 300; i++) { const x = what(); if (x) return x as NonNullable<T>; await Bun.sleep(10); }
  throw new Error(`never happened: ${what}`);
}

test('players in a room see each other play; other rooms are separate', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben'), far = new Page(s.port, 'Cy', 'elsewhere');
  await until(() => ana.view?.players.length === 2 && ben.view?.players.length === 2 && far.view);
  ana.clue('salty');
  const clue = await until(() => ben.view!.clues[0]);
  expect(clue).toMatchObject({ word: 'salty', square: null });
  ben.say({ type: 'guess', clue: clue.id, word: 'salty', square: ana.view!.clues[0]!.square! });
  await until(() => ana.view!.solved.length === 1 && ana.view!.me.square !== null);
  expect(far.view!.players.length).toBe(1);
  expect(far.view!.rows).not.toEqual(ana.view!.rows);
});

test('a refused move is explained only to whoever made it', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ana.view?.players.length === 2);
  ana.clue('  ');
  await until(() => ana.refused.length);
  expect([ana.refused, ben.refused]).toEqual([['Type a clue first.'], []]);
});

test('reloading keeps your square, and a second tab is still you', async () => {
  const s = start();
  const first = new Page(s.port, 'Ana');
  const square = (await until(() => first.view)).me.square;
  const second = new Page(s.port, 'Ana');
  expect((await until(() => second.view)).players.length).toBe(1);
  first.ws.close();
  await until(() => first.closed);
  const third = new Page(s.port, 'Ana');
  expect((await until(() => third.view)).me.square).toBe(square);
});

test('the game survives the server stopping', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana');
  const before = await until(() => ana.view);
  ana.clue('salty');
  await until(() => ana.view!.clues.length);
  await s.restart();
  const back = await until(() => { const p = new Page(s.port, 'Ana'); return p; });
  const after = await until(() => back.view);
  expect([after.rows, after.clues[0]!.word, after.clues[0]!.square]).toEqual([before.rows, 'salty', before.me.square]);
});

test('the game goes on when it cannot be saved', async () => {
  const log = console.error; console.error = () => {};
  cleanup.push(() => { console.error = log; });
  const s = start({ store: { load: () => null, save: () => { throw new Error('disk full'); } } });
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ben.view?.players.length === 2 && ana.view);
  ana.clue('salty');
  await until(() => ben.view!.clues.length + ben.view!.solved.length);
});

test('leaving is seen by the others at once', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ben.view?.players.length === 2);
  ana.say({ type: 'leave' });
  await until(() => ben.view!.players.length === 1);
});

test('only known pages may connect', async () => {
  const s = start();
  const other = new Page(s.port, 'Eve', 'den', undefined, 'https://elsewhere.example');
  await until(() => other.closed);
  expect(other.view).toBeNull();
});

test('nonsense is ignored and a flood is cut off', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana');
  await until(() => ana.view);
  for (const junk of ['', '{', 'null', '{"type":"guess"}', '{"type":"clue","square":1,"word":7}']) ana.ws.send(junk);
  ana.clue('fine');
  await until(() => ana.view!.clues.length);
  for (let i = 0; i < 100; i++) ana.say({ type: 'ping' });
  expect(await until(() => ana.closed)).toBe(1008);
});

test('a room nobody plays in lets go of its connections, so the machine can stop', async () => {
  const s = start({ idleMs: 150 });
  const ana = new Page(s.port, 'Ana');
  expect(await until(() => ana.closed)).toBe(CLOSED_IDLE);
});

test('room names make safe links', () => {
  expect(roomName('  Family Night! ')).toBe('family-night');
  expect(roomName('Café №5')).toBe('cafe-no5');
  expect(roomName('../../etc/passwd')).toBe('etc-passwd');
  expect(roomName('!!!')).toBe('');
});
