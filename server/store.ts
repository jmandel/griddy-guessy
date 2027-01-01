// One JSON file per room, so a stopped or restarted machine forgets nothing.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { State } from '../core/game.ts';

const FORMAT = 1;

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
        const saved = JSON.parse(text);
        return saved.format === FORMAT ? saved.state : null;
      } catch (e) { console.error(`room ${room}: unreadable save, starting over`, e); return null; }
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
