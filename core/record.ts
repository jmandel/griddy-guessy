// What happened in a grid, as a list of facts to keep for good, and how to
// read them back. They are written to be read long after the rules have
// changed: they say what people did, and need no rules to follow.

import type { PlayerId, Square, State } from './game.ts';

interface Who { who: PlayerId; name: string }
export type Fact =
  | ({ type: 'joined' | 'left' } & Who)
  /** The square they were dealt. */
  | ({ type: 'dealt'; square: Square } & Who)
  /** `same`: who else held that square. */
  | ({ type: 'clue'; square: Square; word: string; same: string[] } & Who)
  | { type: 'changed'; word: string }
  /** `square` is null when they took their vote away. */
  | ({ type: 'vote'; square: Square | null } & Who)
  | { type: 'guess'; name: string; square: Square; right: boolean }
  /** Everyone else held the square too, so it was filled in. */
  | { type: 'filled' }
  | { type: 'takenBack' };

export type At<T> = T & { at: number };

/** What happened between two states of the same grid. */
export function changes(before: State, after: State): Fact[] {
  const facts: Fact[] = [], say = (f: Fact) => { facts.push(f); };
  const was = before.players, is = after.players;
  for (const [who, p] of Object.entries(was)) if (!is[who]) say({ type: 'left', who, name: p.name });
  for (const [who, p] of Object.entries(is)) if (!was[who]) say({ type: 'joined', who, name: p.name });

  let { clue } = before;
  for (const g of after.guesses.slice(before.guesses.length)) {
    // A clue can be given and filled in within one move.
    if (clue?.id !== g.clue) {
      const held = Object.entries(was).filter(([, p]) => p.square === g.square), giver = held.find(([, p]) => p.name === g.name);
      say({ type: 'clue', who: giver?.[0] ?? '', name: g.name, square: g.square, word: g.word, same: held.filter((h) => h !== giver).map(([, p]) => p.name) });
    }
    say(g.guesser === null ? { type: 'filled' } : { type: 'guess', name: g.guesser, square: g.guess, right: g.guess === g.square });
    clue = null;
  }
  const now = after.clue;
  if (clue && clue.id !== now?.id) { say({ type: 'takenBack' }); clue = null; }
  if (now && !clue) say({ type: 'clue', who: now.by, name: now.name, square: now.square, word: now.word, same: now.knew.map((id) => is[id]?.name ?? was[id]?.name ?? '') });
  else if (now && clue && now.word !== clue.word) say({ type: 'changed', word: now.word });
  if (now) {
    // (A changed clue starts again with no votes, which needs no saying.)
    const old = clue && clue.word === now.word ? clue.picks : {};
    for (const [who, square] of Object.entries(now.picks)) if (old[who] !== square) say({ type: 'vote', who, name: is[who]!.name, square });
    for (const who of Object.keys(old)) if (!(who in now.picks) && is[who]) say({ type: 'vote', who, name: is[who]!.name, square: null });
  }
  for (const [who, p] of Object.entries(is)) if (p.square !== null && p.square !== was[who]?.square) say({ type: 'dealt', who, name: p.name, square: p.square });
  return facts;
}

/** The facts a grid already has when its record begins: for a new grid, who
 *  is there and what they hold; for one under way, the clues so far too. */
export const factsSoFar = (s: State) => changes({ ...s, players: {}, clue: null, guesses: [] }, s);

export interface Result { right: number; guessed: number; over: boolean; players: string[] }
export function resultOf(facts: At<Fact>[], size: number): Result {
  const done = turnsOf(facts).filter((t) => t.end === 'guessed' || t.end === 'filled');
  return {
    right: done.filter((t) => t.guess?.right !== false).length,
    guessed: done.length,
    over: done.length === size ** 2,
    players: [...new Set(facts.flatMap((f) => (f.type === 'joined' ? [f.name] : [])))],
  };
}

// ---- reading it back ------------------------------------------------------------

/** One clue, from being given to what became of it. */
export interface Turn {
  name: string;
  word: string;
  square: Square;
  same: string[];
  /** What it said before, if it was changed. */
  was: string[];
  votes: At<{ name: string; square: Square | null }>[];
  /** Where each vote stood at the end. */
  standing: { name: string; square: Square }[];
  end: 'guessed' | 'filled' | 'taken back' | 'never guessed';
  guess: { name: string; square: Square; right: boolean } | null;
  from: number;
  to: number | null;
}

export function turnsOf(facts: At<Fact>[]): Turn[] {
  const turns: Turn[] = [];
  let t: Turn | null = null, votes = new Map<string, { name: string; square: Square }>();
  const close = (end: Turn['end'], at: number) => { if (t) Object.assign(t, { end, to: at, standing: [...votes.values()] }); t = null; };
  for (const f of facts) {
    if (f.type === 'clue') {
      votes = new Map();
      turns.push(t = { name: f.name, word: f.word, square: f.square, same: f.same, was: [], votes: [], standing: [], end: 'never guessed', guess: null, from: f.at, to: null });
    } else if (!t) continue;
    else if (f.type === 'changed') { t.was.push(t.word); t.word = f.word; votes.clear(); t.standing = []; }
    else if (f.type === 'vote') {
      t.votes.push({ at: f.at, name: f.name, square: f.square });
      if (f.square === null) votes.delete(f.who); else votes.set(f.who, { name: f.name, square: f.square });
      t.standing = [...votes.values()];
    } else if (f.type === 'left') { votes.delete(f.who); t.standing = [...votes.values()]; } // their vote goes with them
    else if (f.type === 'guess') { t.guess = { name: f.name, square: f.square, right: f.right }; close('guessed', f.at); }
    else if (f.type === 'filled') close('filled', f.at);
    else if (f.type === 'takenBack') close('taken back', f.at);
  }
  return turns;
}

/** A grid as it is listed, and with everything that happened in it. */
export interface PastGrid extends Result { id: number; size: number; rows: string[]; cols: string[]; started: number; ended: number }
export interface GridRecord extends PastGrid { facts: At<Fact>[] }
