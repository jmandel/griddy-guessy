// One JSON file per room, so a stopped or restarted machine forgets nothing.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { State } from '../core/game.ts';

/** Raise this when `State` changes, and add the step from the one before.
 *  People are in the middle of these games: an update must not cost them one.
 *  (server/saves has a game saved by each version, which a test loads.) */
export const FORMAT = 3;
const UPGRADES: Record<number, (s: any) => any> = {
  // Several clues could be out at once. The first stays on the table.
  2: ({ clues, ...s }) => ({ ...s, clue: clues[0] ?? null, guesses: s.guesses.map((g: any) => ({ guesser: null, ...g })) }),
};

/** A saved game as this version has it, or null if it can't be. */
function upgrade(saved: any): State | null {
  let { format, state } = saved;
  while (format < FORMAT && UPGRADES[format]) state = UPGRADES[format++]!(state);
  return format === FORMAT ? state : null;
}

export interface Store {
  load(room: string): State | null;
  save(room: string, state: State): void;
}

export function fileStore(dir: string): Store & { prune(olderThanMs: number): void } {
  mkdirSync(dir, { recursive: true });
  const path = (room: string) => join(dir, `${room}.json`);
  return {
    load(room) {
      let text: string;
      try { text = readFileSync(path(room), 'utf8'); } catch { return null; }
      try {
        const state = upgrade(JSON.parse(text));
        if (state) return state;
      } catch (e) { console.error(`room ${room}`, e); }
      // Never written over: it may yet be wanted.
      console.error(`room ${room}: can't read this save. It is set aside, and the room starts over.`);
      renameSync(path(room), join(dir, `${room}.unread-${Date.now()}`));
      return null;
    },
    save(room, state) {
      // Written beside the old one, then swapped: never half a file.
      writeFileSync(`${path(room)}.new`, JSON.stringify({ format: FORMAT, state }));
      renameSync(`${path(room)}.new`, path(room));
    },
    prune(olderThanMs) {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (Date.now() - statSync(p).mtimeMs > olderThanMs) rmSync(p, { force: true });
      }
    },
  };
}
