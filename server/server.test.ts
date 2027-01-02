// The real server with real WebSockets: what the core can't show by itself.
import { afterEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AWAY_AFTER, label, newRoom, step, viewFor, type View } from '../core/game.ts';
import { turnsOf } from '../core/record.ts';
import { CLOSED_IDLE, CLOSED_LEFT, OLDEST, VERSION, roomName, type Sent, type ToServer } from '../core/protocol.ts';
import { TestClock } from './clock.ts';
import { AWAY_FOR, asSubscription, webPush } from './notify.ts';
import { serve, type Config } from './server.ts';
import { FORMAT, noStore, sqliteStore } from './store.ts';

const ORIGIN = 'https://example.org';
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

function start(more: Partial<Config> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'griddy-'));
  const run = () => serve({ port: 0, store: sqliteStore(dir), origins: [ORIGIN], ...more });
  let server = run();
  cleanup.push(() => rmSync(dir, { recursive: true }), () => server.stop());
  return { get port() { return server.port; }, dir, restart: async () => { await server.stop(); server = run(); } };
}

class Page {
  view: View | null = null;
  refused: string[] = [];
  done = 0;
  left = false;
  taken: string | null = null;
  closed: number | null = null;
  ws: WebSocket;
  constructor(port: number, readonly name: string, room = 'den', token = `token-of-${name}-0123456789`, origin = ORIGIN, size?: number) {
    this.ws = new WebSocket(`ws://localhost:${port}/play?room=${room}`, { headers: { origin } } as any);
    this.ws.onopen = () => this.say({ type: 'hello', version: VERSION, token, name, size });
    this.ws.onmessage = ({ data }) => {
      const m: Sent = JSON.parse(data);
      this.done = m.done;
      if (m.type === 'left') this.left = true;
      if (m.type === 'taken') this.taken = m.name;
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
  const clue = await until(() => ben.view!.clue);
  expect(clue).toMatchObject({ word: 'salty', square: null });
  ben.say({ type: 'guess', clue: clue.id, square: ana.view!.clue!.square! });
  await until(() => ana.view!.solved.length === 1 && ana.view!.me.square !== null);
  expect(far.view!.players.length).toBe(1);
  expect(far.view!.rows).not.toEqual(ana.view!.rows);
});

test('whoever creates a room chooses its first grid size, and later arrivals do not change it', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana', 'small', undefined, ORIGIN, 4);
  expect((await until(() => ana.view)).size).toBe(4);
  const ben = new Page(s.port, 'Ben', 'small', undefined, ORIGIN, 5);
  expect((await until(() => ben.view)).size).toBe(4);
  const cy = new Page(s.port, 'Cy', 'usual');
  expect((await until(() => cy.view)).size).toBe(5);
});

test('every message says how many of your moves it takes in', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ana.view?.players.length === 2 && ben.view);
  ana.clue('two words'); ana.clue('salty'); ana.say({ type: 'ping' });
  await until(() => ana.view!.clue);
  expect([ana.done, ben.done, ana.refused.length]).toEqual([2, 0, 1]);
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
  await until(() => ana.view!.clue);
  await s.restart();
  const back = await until(() => { const p = new Page(s.port, 'Ana'); return p; });
  const after = await until(() => back.view);
  expect([after.rows, after.clue!.word, after.clue!.square]).toEqual([before.rows, 'salty', before.me.square]);
});

test('the game goes on when it cannot be saved', async () => {
  const log = console.error; console.error = () => {};
  cleanup.push(() => { console.error = log; });
  const s = start({ store: { ...noStore, save: () => { throw new Error('disk full'); } } });
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ben.view?.players.length === 2 && ana.view);
  ana.clue('salty');
  await until(() => ben.view!.clue || ben.view!.solved.length);
});

const FIELDS = {
  guesses: ['clue', 'guess', 'guesser', 'name', 'square', 'word'],
  players: ['goneSince', 'name', 'square'],
  clue: ['by', 'id', 'knew', 'name', 'picks', 'square', 'word'],
};
test('a game saved by any earlier version carries on', () => {
  const saves = new URL('./saves/', import.meta.url).pathname;
  const formats = readdirSync(saves).map((f) => parseInt(f)).sort();
  expect(formats.at(-1)).toBe(FORMAT); // a new format needs its own example here
  for (const format of formats) {
    const dir = mkdtempSync(join(tmpdir(), 'griddy-'));
    cleanup.push(() => rmSync(dir, { recursive: true }));
    copyFileSync(`${saves}${format}.json`, join(dir, 'old.json'));
    const s = sqliteStore(dir).load('old')!;
    expect([s.rows, s.guesses.map((g) => g.word), Object.values(s.players).map((p) => p.name)]).toEqual([['avocado', 'suitcase', 'president', 'mountain'], ['salty'], ['Ana', 'Ben']]);
    // A changed State needs a new format, an upgrade and an example.
    expect(Object.keys(s).sort()).toEqual(Object.keys(newRoom(1)).sort());
    for (const [k, example] of [['guesses', s.guesses[0]], ['players', s.players.ana], ['clue', s.clue]] as const) expect({ [k]: Object.keys(example!).sort() }).toEqual({ [k]: FIELDS[k] });
    expect(viewFor(s, 'ana', 1)!.clue!.word).toBe('sunny');
    const { refused } = step(s, { type: 'guess', id: 'ben', clue: s.clue!.id, square: s.clue!.square }, 1);
    expect(refused).toBeUndefined();
  }
});

test('a save that cannot be read is set aside, not written over', () => {
  const dir = mkdtempSync(join(tmpdir(), 'griddy-'));
  const log = console.error; console.error = () => {};
  cleanup.push(() => { console.error = log; }, () => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'den.json'), '{"format":999,"state":{"from":"the future"}}');
  const store = sqliteStore(dir);
  expect(store.load('den')).toBeNull();
  expect(new Database(join(dir, 'griddy.sqlite')).query('SELECT name, format, state FROM unread').all()).toEqual([{ name: 'den', format: 999, state: '{"from":"the future"}' }]);
  store.close();
});

test('every grid is recorded, and can be looked back at once it is finished with', async () => {
  const clock = new TestClock(), s = start({ clock });
  const get = async (q: string) => { const r = await fetch(`http://localhost:${s.port}/past?${q}`, { headers: { origin: ORIGIN } }); return r.ok ? r.json() as any : r.status; };
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ben.view?.players.length === 2 && ana.view);
  const square = ana.view!.me.square!, rows = ana.view!.rows;
  ana.clue('salty');
  const clue = await until(() => ben.view!.clue);
  ben.say({ type: 'pick', clue: clue.id, square });
  await until(() => ana.view!.clue!.picks.length);
  clock.advance(4000);
  ben.say({ type: 'guess', clue: clue.id, square });
  await until(() => ana.view!.solved.length);
  expect(await get('room=den')).toEqual([]); // still being played: its record has secrets
  expect(await get('room=den&grid=1')).toBe(404);
  await s.restart(); // the record goes on across a restart
  const back = new Page(s.port, 'Ana');
  await until(() => back.view);
  back.say({ type: 'newGrid', round: 1, size: 5 });
  await until(() => back.view!.round === 2);
  const [past, ...rest] = await get('room=den');
  expect(rest).toEqual([]);
  expect({ ...past, players: past.players.sort() }).toMatchObject({ rows, size: 5, right: 1, guessed: 1, over: false, players: ['Ana', 'Ben'] });
  const turns = turnsOf((await get(`room=den&grid=${past.id}`)).facts);
  expect(turns).toMatchObject([{ word: 'salty', name: 'Ana', square, votes: [{ name: 'Ben', square }], guess: { name: 'Ben', right: true } }]);
  expect(turns[0]!.to! - turns[0]!.from).toBe(4000);
  expect(await get(`room=elsewhere&grid=${past.id}`)).toBe(404);
});

test('leaving for good is seen by the others at once, and can be done without joining first', async () => {
  const s = start();
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ben.view?.players.length === 2);
  const tab = new Page(s.port, 'Ana');
  await until(() => tab.view);
  ana.say({ type: 'leave', token: 'token-of-Ana-0123456789' });
  await until(() => ana.left && tab.left); // every tab of theirs is told…
  await until(() => ana.closed === CLOSED_LEFT && tab.closed === CLOSED_LEFT); // …and closed
  await until(() => ben.view!.players.length === 1);
  const cy = new Page(s.port, 'Cy');
  await until(() => ben.view!.players.length === 2);
  cy.ws.close();
  const ws = new WebSocket(`ws://localhost:${s.port}/play?room=den`, { headers: { origin: ORIGIN } } as any);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'leave', token: 'token-of-Cy-0123456789' }));
  await until(() => ben.view!.players.length === 1);
});

test('the page people have open when the server is updated goes on working', async () => {
  const s = start(), ana = new Page(s.port, 'Ana');
  await until(() => ana.view);
  const ws = new WebSocket(`ws://localhost:${s.port}/play?room=den`, { headers: { origin: ORIGIN } } as any);
  let solved = 0, told = '';
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); told = m.type; solved = m.view?.solved.length ?? solved; };
  ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', version: OLDEST, token: 'token-of-Old-0123456789', name: 'Old' }));
  await until(() => ana.view!.players.length === 2);
  ana.clue('salty'); await until(() => ana.view!.clue || ana.view!.solved.length); const { clue } = ana.view!;
  if (clue) ws.send(JSON.stringify({ type: 'guess', clue: clue.id, word: 'salty', square: clue.square }));
  await until(() => solved === 1);
  expect(told).toBe('view');
});

test('a page from long before is told to reload, and does not join', async () => {
  const s = start();
  const told = await new Promise((done) => {
    const ws = new WebSocket(`ws://localhost:${s.port}/play?room=den`, { headers: { origin: ORIGIN } } as any);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token: 'token-of-Old-0123456789', name: 'Old' }));
    ws.onmessage = ({ data }) => done(JSON.parse(data).type);
  });
  const ana = new Page(s.port, 'Ana');
  expect([told, (await until(() => ana.view)).players.length]).toEqual(['reload', 1]);
});

/** Ana, Ben and Cy in a room with notifications on for all, and what was sent. */
async function notified() {
  const clock = new TestClock(), sent: [string, string, string][] = [], dir = mkdtempSync(join(tmpdir(), 'griddy-'));
  const store = sqliteStore(dir);
  let answer: 'sent' | 'gone' = 'sent';
  const s = start({ clock, store, notify: { key: 'the key', subs: store, send: async (to, m) => { sent.push([to.endpoint.split('/').at(-1)!, m.title, m.body]); return answer; } } });
  cleanup.push(() => rmSync(dir, { recursive: true }));
  const page = async (name: string) => { const p = new Page(s.port, name); await until(() => p.view); return p; };
  const ask = (p: Page, device = p.name) => p.say({ type: 'notify', to: { endpoint: `https://fcm.googleapis.com/fcm/send/${device}`, keys: { p256dh: 'p', auth: 'a' } } });
  const settle = () => Bun.sleep(30); // messages are on their way
  const [ana, ben, cy] = [await page('Ana'), await page('Ben'), await page('Cy')];
  for (const p of [ana, ben, cy]) ask(p);
  await until(() => ana.view!.players.length === 3);
  await settle();
  // Three different squares, so that everyone may guess.
  for (let n = 1; new Set([ana, ben, cy].map((p) => p.view!.me.square)).size < 3; n++) { ana.say({ type: 'newGrid', round: n, size: 5 }); await until(() => [ana, ben, cy].every((p) => p.view!.round === n + 1)); }
  return { clock, sent, store, settle, page, ask, ana, ben, cy, goneNow: () => { answer = 'gone'; } };
}

test('people looking at the room are never notified; someone away is, once it has been two minutes', async () => {
  const { clock, sent, settle, ana, ben, cy } = await notified();
  ben.ws.close(); await until(() => ben.closed); await settle();
  cy.say({ type: 'looking', on: false }); await settle(); // phone put down, still connected
  clock.advance(AWAY_FOR - 1000);
  ana.clue('salty'); await until(() => cy.view!.clue); await settle();
  expect(sent).toEqual([]);
  clock.advance(1000);
  expect(sent.toSorted()).toEqual([['Ben', 'salty', 'Ana’s clue in den. Where does it go?'], ['Cy', 'salty', 'Ana’s clue in den. Where does it go?']]);
  clock.advance(AWAY_FOR * 5);
  expect(sent.length).toBe(2); // once
});

test('coming back to the room, or the clue being guessed, calls it off', async () => {
  const { clock, sent, settle, ana, ben, cy } = await notified();
  for (const p of [ben, cy]) p.say({ type: 'looking', on: false });
  await settle(); clock.advance(60_000);
  ana.clue('salty'); const clue = await until(() => cy.view!.clue); await settle();
  cy.say({ type: 'looking', on: true }); await settle();
  cy.say({ type: 'guess', clue: clue.id, square: ana.view!.clue!.square! });
  await until(() => ben.view!.solved.length); await settle();
  clock.advance(AWAY_FOR * 5);
  expect(sent).toEqual([]);
});

test('whoever gave a clue and went away hears what became of it', async () => {
  const { clock, sent, settle, ana, ben } = await notified();
  ana.clue('salty'); const clue = await until(() => ben.view!.clue), square = ana.view!.clue!.square!;
  ana.ws.close(); await until(() => ana.closed); await settle(); clock.advance(AWAY_FOR * 2);
  ben.say({ type: 'guess', clue: clue.id, square });
  await until(() => ben.view!.solved.length); await settle();
  expect(sent).toEqual([['Ana', '“salty” was guessed', `Ben said ${label({ size: 5 }, square)} in den. Right!`]]);
});

test('once nobody is connected what is waiting is sent, because the machine may be put to sleep', async () => {
  const { sent, settle, ana, ben, cy } = await notified();
  for (const p of [ben, cy]) { p.ws.close(); await until(() => p.closed); }
  ana.clue('salty'); await until(() => ana.view!.clue); await settle();
  expect(sent).toEqual([]);
  ana.ws.close(); await until(() => ana.closed); await settle();
  expect(sent.map(([to]) => to).sort()).toEqual(['Ben', 'Cy']);
});

test('on one screen, your other devices stay quiet', async () => {
  const { clock, sent, settle, page, ask, ana, ben, cy } = await notified();
  const phone = await page('Ben'); ask(phone, 'Bens-phone'); await settle();
  phone.ws.close(); await until(() => phone.closed); await settle(); clock.advance(AWAY_FOR * 3);
  const give = async (word: string) => { ana.clue(word); const clue = await until(() => cy.view!.clue); await settle(); return clue; };
  const clue = await give('salty'); clock.advance(AWAY_FOR * 3);
  expect(sent.filter(([to]) => to.startsWith('Ben'))).toEqual([]);
  ben.ws.close(); await until(() => ben.closed); await settle(); clock.advance(AWAY_FOR);
  cy.say({ type: 'guess', clue: clue.id, square: ana.view!.clue!.square! }); await until(() => ana.view!.me.square !== null); await give('briny');
  expect(sent.filter(([to]) => to.startsWith('Ben')).map(([to, word]) => [to, word]).sort()).toEqual([['Ben', 'briny'], ['Bens-phone', 'briny']]);
});

test('turning it off, leaving for good, or a browser that has gone: nothing more is sent', async () => {
  const { clock, sent, store, settle, ana, ben, cy, goneNow } = await notified();
  const id = (p: Page) => p.view!.me.id, [bens, cys] = [id(ben), id(cy)];
  ben.say({ type: 'notify', to: null, endpoint: 'https://fcm.googleapis.com/fcm/send/Ben' }); await settle();
  expect(store.subscribers('den', bens)).toEqual([]);
  expect(store.subscribers('den', cys).length).toBe(1);
  goneNow(); cy.ws.close(); await until(() => cy.closed); await settle(); clock.advance(AWAY_FOR * 2);
  ana.clue('salty'); await until(() => ben.view!.clue); await settle();
  expect([sent.length, store.subscribers('den', cys)]).toEqual([1, []]);
  const anas = id(ana); ana.say({ type: 'leave', token: 'token-of-Ana-0123456789' }); await until(() => ana.left);
  expect(store.subscribers('den', anas)).toEqual([]);
});

test('notifications go to browsers’ push services and nowhere else', () => {
  const at = (endpoint: string) => asSubscription({ endpoint, keys: { p256dh: 'p', auth: 'a' } })?.endpoint ?? null;
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) expect(at(ok)).toBe(ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evil.example/fcm.googleapis.com', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8443/x', 'https://user@169.254.169.254/x', 'file:///etc/passwd', '']) expect(at(bad)).toBeNull();
  expect(asSubscription({ endpoint: 'https://fcm.googleapis.com/x' })).toBeNull();
});

test('a server makes its keys once, and keeps them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'griddy-')); cleanup.push(() => rmSync(dir, { recursive: true }));
  const key = () => { const store = sqliteStore(dir); const k = webPush(store, 'https://example.org').key; store.close(); return k; };
  const first = key();
  expect(first).toMatch(/^[\w-]{87}$/);
  expect(key()).toBe(first);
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
  await until(() => ana.view!.clue);
  for (let i = 0; i < 100; i++) ana.say({ type: 'ping' });
  expect(await until(() => ana.closed)).toBe(1008);
});

test('someone who disconnects shows as away after five seconds, and is back at once', async () => {
  const clock = new TestClock(), s = start({ clock });
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ben.view?.players.length === 2 && ana.view);
  const doing = () => ben.view!.players.find((p) => p.name === 'Ana')!.doing;
  ana.ws.close();
  await until(() => ana.closed);
  await Bun.sleep(30); // the server hears of it
  clock.advance(AWAY_AFTER - 1);
  await Bun.sleep(30);
  expect(doing()).toBe('thinking');
  clock.advance(10);
  await until(() => doing() === 'away');
  new Page(s.port, 'Ana');
  await until(() => doing() === 'thinking');
});

test('a room nobody plays in for half an hour lets go of its connections, so the machine can stop', async () => {
  const clock = new TestClock(), s = start({ clock });
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben'), cy = new Page(s.port, 'Cy', 'elsewhere');
  await until(() => ana.view?.players.length === 2 && cy.view);
  clock.advance(29 * 60_000);
  cy.clue('still');
  await until(() => cy.view!.clue);
  clock.advance(2 * 60_000);
  await until(() => ana.closed === CLOSED_IDLE && ben.closed === CLOSED_IDLE);
  await Bun.sleep(30);
  expect(cy.closed).toBeNull();
});

test('a room on nobody’s screen is let go after five minutes, and one that somebody has open is not', async () => {
  const clock = new TestClock(), s = start({ clock });
  const ana = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben'), cy = new Page(s.port, 'Cy'), eve = new Page(s.port, 'Eve', 'elsewhere'), dee = new Page(s.port, 'Dee', 'elsewhere');
  const early = new WebSocket(`ws://localhost:${s.port}/play?room=start-page`, { headers: { origin: ORIGIN } } as any);
  let earlyClosed = 0; early.onclose = (e) => { earlyClosed = e.code; };
  await until(() => ana.view?.players.length === 3 && dee.view?.players.length === 2 && early.readyState === WebSocket.OPEN);
  for (const p of [ana, ben, dee]) p.say({ type: 'looking', on: false });
  cy.say({ type: 'leave', token: 'token-of-Cy-0123456789' }); // and someone who has left isn't looking
  await until(() => cy.left); await Bun.sleep(30);
  clock.advance(4 * 60_000); await Bun.sleep(30);
  expect([ana.closed, ben.closed, dee.closed]).toEqual([null, null, null]);
  clock.advance(2 * 60_000);
  await until(() => ana.closed === CLOSED_IDLE && ben.closed === CLOSED_IDLE && earlyClosed === CLOSED_IDLE);
  await Bun.sleep(30);
  expect([eve.closed, dee.closed]).toEqual([null, null]); // Eve is still looking
});

const hello = (name: string, more = {}) => ({ type: 'hello' as const, version: VERSION, token: `token-of-${name}-0123456789`, name, ...more });
test('a name that is in the room already is asked about: the same person goes on as one player, on both devices', async () => {
  const s = start(), phone = new Page(s.port, 'Ana'), ben = new Page(s.port, 'Ben');
  await until(() => ben.view?.players.length === 2);
  const fold = new Page(s.port, 'Ana', 'den', 'token-of-the-fold-0123456789');
  expect(await until(() => fold.taken)).toBe('Ana');
  expect([fold.view, ben.view!.players.length]).toEqual([null, 2]);
  fold.say({ ...hello('Ana'), token: 'token-of-the-fold-0123456789', itsMe: true });
  await until(() => fold.view);
  expect(fold.view!.me).toEqual(phone.view!.me);
  fold.clue('salty');
  await until(() => phone.view!.clue || phone.view!.solved.length);
  expect(phone.view!.clue?.mine ?? true).toBe(true);
  // One of them going doesn't make her away, and neither device is asked again.
  phone.ws.close(); await until(() => phone.closed);
  await s.restart();
  const again = new Page(s.port, 'Ana', 'den', 'token-of-the-fold-0123456789'), first = new Page(s.port, 'Ana');
  await until(() => again.view && first.view);
  expect([again.view!.me.id, first.view!.me.id, again.taken]).toEqual([phone.view!.me.id, phone.view!.me.id, null]);
});

test('someone who was in the room as two players can become one, with their notifications', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'griddy-')), store = sqliteStore(dir); cleanup.push(() => rmSync(dir, { recursive: true }));
  const s = start({ store, notify: { key: 'k', subs: store, send: async () => 'sent' } });
  const ana = new Page(s.port, 'Ana'), two = new Page(s.port, 'Ana 2'), tab = new Page(s.port, 'Ana 2');
  await until(() => ana.view?.players.length === 2 && two.view && tab.view);
  two.say({ type: 'notify', to: { endpoint: 'https://fcm.googleapis.com/fcm/send/two', keys: { p256dh: 'p', auth: 'a' } } });
  two.say({ ...hello('Ana 2'), name: 'Ana' });
  await until(() => two.taken);
  expect(ana.view!.players.length).toBe(2);
  two.say({ ...hello('Ana 2'), name: 'Ana', itsMe: true });
  await until(() => [ana, two, tab].every((p) => p.view!.players.length === 1 && p.view!.me.id === ana.view!.me.id));
  expect(store.subscribers('den', ana.view!.me.id).length).toBe(1);
  // Leaving for good on one device is leaving on all of them.
  two.say({ type: 'leave', token: 'token-of-Ana 2-0123456789' });
  await until(() => ana.left && two.left && tab.left);
});

test('someone else with the same name takes another, and a page from before the question is not stuck', async () => {
  const s = start(), ana = new Page(s.port, 'Ana'); await until(() => ana.view);
  const other = new Page(s.port, 'Ana', 'den', 'token-of-another-0123456789'); await until(() => other.taken);
  other.say({ ...hello('Anya'), token: 'token-of-another-0123456789' });
  await until(() => ana.view!.players.length === 2);
  other.say({ ...hello('Ana'), token: 'token-of-another-0123456789', version: 3 });
  await Bun.sleep(50);
  expect(ana.view!.players.map((p) => p.name).sort()).toEqual(['Ana', 'Anya']);
});

test('room names make safe links', () => {
  expect(roomName('  Family Night! ')).toBe('family-night');
  expect(roomName('Café №5')).toBe('cafe-no5');
  expect(roomName('../../etc/passwd')).toBe('etc-passwd');
  expect(roomName('!!!')).toBe('');
});
