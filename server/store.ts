// Everything kept, in one SQLite file: each room as it is now, and a record of
// every grid ever played in it. A move is saved to both at once or not at all.
import { Database } from 'bun:sqlite';
import { mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { isOver, type PlayerId, type State } from '../core/game.ts';
import { changes, factsSoFar, resultOf, type At, type Fact, type GridRecord, type PastGrid } from '../core/record.ts';
import type { Subscription, Subscriptions } from './notify.ts';

/** Raise this when `State` changes, and add the step from the one before.
 *  People are in the middle of these games: an update must not cost them one.
 *  (server/saves has a game saved by each version, which a test loads.) */
export const FORMAT = 6;
const UPGRADES: Record<number, (s: any) => any> = {
  // Several clues could be out at once. The first stays on the table.
  2: ({ clues, ...s }) => ({ ...s, clue: clues[0] ?? null, guesses: s.guesses.map((g: any) => ({ guesser: null, ...g })) }),
  // A clue could be changed, and said what it was before.
  3: ({ clue, ...s }) => { if (clue) delete clue.was; return { ...s, clue }; },
  // Whoever held a clue's square too sat it out, and it could be filled in with nobody guessing.
  4: ({ clue, ...s }) => { if (clue) delete clue.knew; return { ...s, clue, guesses: s.guesses.map((g: any) => ({ ...g, guesser: g.guesser ?? g.name })) }; },
  // Only whoever locked a guess in was kept. (If that is the giver, nobody did: see above.)
  5: (s) => ({ ...s, guesses: s.guesses.map((g: any) => ({ ...g, votes: g.guesser === g.name ? [] : [{ name: g.guesser, square: g.guess }] })) }),
};

/** A saved game as this version has it, or null if it can't be. */
function upgrade({ format, state }: { format: number; state: any }): State | null {
  while (format < FORMAT && UPGRADES[format]) state = UPGRADES[format++]!(state);
  return format === FORMAT ? state : null;
}

export interface Store {
  load(room: string): State | null;
  /** Keep the move that led from one state to the next. */
  save(room: string, before: State | null, after: State, at: number): void;
  /** Grids that are finished with, latest first. Never the one being played:
   *  its record has everyone's secrets. */
  past(room: string): PastGrid[];
  record(room: string, grid: number): GridRecord | null;
  /** Which player a device is in a room. It is one of its own unless they said
   *  that they are someone already there. */
  who(room: string, device: string): PlayerId;
  /** This device is that player, and so is any other that was `from`. */
  isNow(room: string, device: string, player: PlayerId, from: PlayerId): void;
  /** The player left for good: each of their devices is one of its own again. */
  letGo(room: string, player: PlayerId): void;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS rooms (name TEXT PRIMARY KEY, format INTEGER NOT NULL, state TEXT NOT NULL, saved INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS unread (name TEXT NOT NULL, format INTEGER, state TEXT NOT NULL, aside INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS grids (
    id INTEGER PRIMARY KEY, room TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER,
    size INTEGER NOT NULL, rows TEXT NOT NULL, cols TEXT NOT NULL, result TEXT);
  CREATE INDEX IF NOT EXISTS grids_of_room ON grids (room, id);
  CREATE TABLE IF NOT EXISTS facts (grid INTEGER NOT NULL REFERENCES grids (id), n INTEGER NOT NULL, at INTEGER NOT NULL, fact TEXT NOT NULL, PRIMARY KEY (grid, n)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS subscriptions (room TEXT NOT NULL, endpoint TEXT NOT NULL, player TEXT NOT NULL, keys TEXT NOT NULL, made INTEGER NOT NULL, PRIMARY KEY (room, endpoint)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS devices (room TEXT NOT NULL, device TEXT NOT NULL, player TEXT NOT NULL, PRIMARY KEY (room, device)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export const databaseFile = (dir: string) => join(dir, 'griddy.sqlite');

export function sqliteStore(dir: string): Store & Subscriptions & { close(): void; forgetRooms(olderThan: number): void } {
  mkdirSync(dir, { recursive: true });
  const db = new Database(databaseFile(dir), { create: true, strict: true });
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  const q = {
    room: db.query<{ format: number; state: string }, [string]>('SELECT format, state FROM rooms WHERE name = ?'),
    keep: db.query('INSERT INTO rooms VALUES (?1, ?2, ?3, ?4) ON CONFLICT (name) DO UPDATE SET format = ?2, state = ?3, saved = ?4'),
    playing: db.query<{ id: number }, [string]>('SELECT id FROM grids WHERE room = ? AND ended IS NULL ORDER BY id DESC LIMIT 1'),
    begin: db.query<{ id: number }, [string, number, number, string, string]>('INSERT INTO grids (room, started, size, rows, cols) VALUES (?, ?, ?, ?, ?) RETURNING id'),
    end: db.query('UPDATE grids SET ended = ?, result = ? WHERE id = ?'),
    add: db.query('INSERT INTO facts SELECT ?1, COALESCE(MAX(n), 0) + 1, ?2, ?3 FROM facts WHERE grid = ?1'),
    facts: db.query<{ at: number; fact: string }, [number]>('SELECT at, fact FROM facts WHERE grid = ? ORDER BY n'),
    who: db.query<{ player: string }, [string, string]>('SELECT player FROM devices WHERE room = ? AND device = ?'),
    past: db.query<any, [string]>('SELECT * FROM grids WHERE room = ? AND ended IS NOT NULL ORDER BY id DESC'),
    one: db.query<any, [string, number]>('SELECT * FROM grids WHERE room = ? AND id = ? AND ended IS NOT NULL'),
  };
  const factsOf = (grid: number) => q.facts.all(grid).map(({ at, fact }): At<Fact> => ({ at, ...JSON.parse(fact) }));
  const read = ({ result, rows, cols, room: _, ...g }: any): PastGrid => ({ ...g, rows: JSON.parse(rows), cols: JSON.parse(cols), ...JSON.parse(result) });

  const save = db.transaction((room: string, before: State | null, after: State, at: number) => {
    q.keep.run(room, FORMAT, JSON.stringify(after), at);
    const add = (grid: number, facts: Fact[]) => { for (const f of facts) q.add.run(grid, at, JSON.stringify(f)); };
    const finish = (grid: number, size: number) => q.end.run(at, JSON.stringify(resultOf(factsOf(grid), size)), grid);
    let grid = q.playing.get(room)?.id;
    if (before && before.round !== after.round && grid !== undefined) { finish(grid, before.size); grid = undefined; }
    if (grid !== undefined && before) add(grid, changes(before, after));
    // A finished grid stays finished, whoever comes and goes after.
    else if (!before || before.round !== after.round || !isOver(after)) {
      // (A record left open by a room that has since started over.)
      if (grid !== undefined) { const { size } = db.query<{ size: number }, [number]>('SELECT size FROM grids WHERE id = ?').get(grid)!; finish(grid, size); }
      grid = q.begin.get(room, at, after.size, JSON.stringify(after.rows), JSON.stringify(after.cols))!.id;
      add(grid, factsSoFar(after));
    }
    if (grid !== undefined && isOver(after)) finish(grid, after.size);
  });

  const store = {
    load(room: string): State | null {
      const saved = q.room.get(room);
      if (!saved) return null;
      try {
        const state = upgrade({ format: saved.format, state: JSON.parse(saved.state) });
        if (state) return state;
      } catch (e) { console.error(`room ${room}`, e); }
      console.error(`room ${room}: can't read this save. It is set aside, and the room starts over.`);
      db.query('INSERT INTO unread VALUES (?, ?, ?, ?)').run(room, saved.format, saved.state, Date.now());
      return null;
    },
    save(room: string, before: State | null, after: State, at: number) { save.immediate(room, before, after, at); },
    past: (room: string) => q.past.all(room).map(read).filter((g) => g.guessed > 0),
    record(room: string, grid: number) { const g = q.one.get(room, grid); return g ? { ...read(g), facts: factsOf(grid) } : null; },
    who: (room: string, device: string) => q.who.get(room, device)?.player ?? device,
    isNow: db.transaction((room: string, device: string, player: string, from: string) => {
      for (const t of ['devices', 'subscriptions']) db.query(`UPDATE ${t} SET player = ? WHERE room = ? AND player = ?`).run(player, room, from);
      db.query('INSERT OR REPLACE INTO devices VALUES (?, ?, ?)').run(room, device, player);
    }),
    letGo(room: string, player: string) { db.query('DELETE FROM devices WHERE room = ? AND player = ?').run(room, player); },
    /** Rooms nobody has played in for long start afresh. Their records stay. */
    forgetRooms(olderThan: number) {
      db.query('DELETE FROM rooms WHERE saved < ?').run(olderThan);
      for (const t of ['subscriptions', 'devices']) db.exec(`DELETE FROM ${t} WHERE room NOT IN (SELECT name FROM rooms)`);
    },
    subscribe(room: string, player: string, { endpoint, keys }: Subscription) {
      db.query('INSERT OR REPLACE INTO subscriptions VALUES (?, ?, ?, ?, ?)').run(room, endpoint, player, JSON.stringify(keys), Date.now());
      // (More devices than anyone has: old ones nobody turned off.)
      db.query('DELETE FROM subscriptions WHERE room = ?1 AND player = ?2 AND endpoint NOT IN (SELECT endpoint FROM subscriptions WHERE room = ?1 AND player = ?2 ORDER BY made DESC LIMIT 8)').run(room, player);
    },
    unsubscribe(room: string, player: string, endpoint?: string) {
      db.query('DELETE FROM subscriptions WHERE room = ?1 AND player = ?2 AND (?3 IS NULL OR endpoint = ?3)').run(room, player, endpoint ?? null);
    },
    gone(endpoint: string) { db.query('DELETE FROM subscriptions WHERE endpoint = ?').run(endpoint); },
    subscribers: (room: string, player: string): Subscription[] =>
      db.query<{ endpoint: string; keys: string }, [string, string]>('SELECT endpoint, keys FROM subscriptions WHERE room = ? AND player = ?').all(room, player).map(({ endpoint, keys }) => ({ endpoint, keys: JSON.parse(keys) })),
    keep(name: string, make: () => string) {
      const kept = db.query<{ value: string }, [string]>('SELECT value FROM settings WHERE name = ?'), had = kept.get(name);
      if (!had) db.query('INSERT INTO settings VALUES (?, ?)').run(name, make());
      return (had ?? kept.get(name))!.value;
    },
    close() { db.close(); },
  };
  importFiles(dir, (room, format, state) => q.keep.run(room, format, state, Date.now()));
  return store;
}

/** Rooms used to be a JSON file each. */
function importFiles(dir: string, keep: (room: string, format: number, state: string) => void) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  if (files.length) mkdirSync(join(dir, 'imported'), { recursive: true });
  for (const f of files) {
    try { const { format, state } = JSON.parse(readFileSync(join(dir, f), 'utf8')); keep(f.slice(0, -5), format, JSON.stringify(state)); }
    catch (e) { console.error(`${f}: not imported`, e); }
    renameSync(join(dir, f), join(dir, 'imported', f));
  }
}

/** Keeps nothing, for tests that don't look. */
export const noStore: Store = { load: () => null, save() {}, past: () => [], record: () => null, who: (_, device) => device, isNow() {}, letGo() {} };
