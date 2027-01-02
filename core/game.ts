// The whole game, as plain data and pure functions. Nothing here knows about
// sockets, clocks or storage: the server passes the time in.
//
//   step(state, event, now)  → the next state (or why the event was refused)
//   viewFor(state, id, now)  → what that player's screen may show
//   nextChange(state, now)   → when to step again with { type: 'tick' }
//
// Everyone here holds a secret square, drawn at random from the open ones, so
// two people may hold the same one without knowing. Whoever gives a clue
// first takes the square: anyone else holding it draws another, and sits that
// clue out. Every square gets one clue and one guess, and there is one clue on
// the table at a time, for everyone to think about together.
//
// The game cannot get stuck. A clue is final, so every clue and every guess
// brings the end nearer. Whoever is here with no clue out
// holds an open square while there is one. A clue nobody could guess is filled
// in, and one that only people who are away could guess can be, by those here. So two people who are here always have a move between them,
// whoever else has left, and however they left.

import { CARDS, TURNS, wordShown, type Laid } from './cards.ts';

export type Square = number; // row * size + column
export type PlayerId = string;

export const SIZES = [4, 5];
/** Gone this long, a player shows as away (a reload is over sooner). */
export const AWAY_AFTER = 5_000;
/** Away this long, they are forgotten. Until then, or until they leave for good, they
 *  keep their place: people can belong to many rooms. */
export const FORGOTTEN_AFTER = 30 * 24 * 60 * 60_000;
/** How many can be here at once, and how many can belong. */
export const MAX_PLAYERS = 20;
export const MAX_MEMBERS = 60;
export const MAX_NAME = 20;
export const MAX_WORD = 30;
const NEWS_KEPT = 8;

export interface Player {
  name: string;
  /** The secret square they hold: none while their clue is out, or when no
   *  square is open. */
  square: Square | null;
  /** When their last connection closed. */
  goneSince: number | null;
}

/** The clue on the table, waiting for its one guess. It stays even if its
 *  player leaves. */
export interface Clue {
  id: number;
  by: PlayerId;
  name: string;
  square: Square;
  word: string;
  /** Players who held this square too. They know the answer, so they don't guess. */
  knew: PlayerId[];
  /** Where each of the others thinks it goes. */
  picks: Record<PlayerId, Square>;
}

/** A clue that has been guessed: solved if `guess` is its square. */
export interface Guess {
  clue: number;
  square: Square;
  guess: Square;
  word: string;
  name: string;
  guesser: string | null;
}

/** Something that happened, as a sentence. Results matter more than comings and goings. */
export interface News { n: number; text: string; result: boolean }

export interface State {
  round: number;
  size: number;
  rows: string[];
  cols: string[];
  /** The word cards: first those beside the rows, then those above the columns. */
  cards: Laid[];
  /** How often they have been turned: every set of cards gives four grids. */
  turn: number;
  /** Cards used since the box was last shuffled. */
  dealt: number[];
  players: Record<PlayerId, Player>;
  clue: Clue | null;
  guesses: Guess[];
  news: News[];
  counter: number;
  random: number;
}

export type Event =
  | { type: 'join'; id: PlayerId; name: string }
  | { type: 'disconnect'; id: PlayerId }
  /** Give up their place, unlike a disconnection. */
  | { type: 'leave'; id: PlayerId }
  /** Two players turn out to be one person, on two devices: they go on as `into`. */
  | { type: 'merge'; id: PlayerId; into: PlayerId }
  /** `square` is the one they were looking at when they wrote it. */
  | { type: 'clue'; id: PlayerId; square: Square; word: string }
  | { type: 'pick'; id: PlayerId; clue: number; square: Square | null }
  | { type: 'guess'; id: PlayerId; clue: number; square: Square }
  /** Nobody here can guess the clue, and they won't wait for those who can. */
  | { type: 'fillIn'; id: PlayerId; clue: number }
  | { type: 'newGrid'; id: PlayerId; round: number; size: number }
  | { type: 'tick' };

export interface Outcome {
  state: State;
  /** Why nothing happened, as a sentence for the player who tried. */
  refused?: string;
}

export function newRoom(seed: number, size = 5): State {
  const s: State = {
    round: 0, size, rows: [], cols: [], cards: [], turn: 0, dealt: [], players: {}, clue: null, guesses: [], news: [], counter: 0, random: seed >>> 0,
  };
  layOut(s, size);
  return s;
}

export function step(state: State, event: Event, now: number): Outcome {
  const s = structuredClone(state);
  forget(s, now);
  const refused = handle(s, event, now);
  if (refused) return { state, refused };
  fillInIfEveryoneKnew(s);
  for (const id of Object.keys(s.players)) draw(s, id, now);
  return { state: s };
}

function handle(s: State, e: Event, now: number): string | undefined {
  if (e.type === 'tick') return;
  if (e.type === 'join') return join(s, e.id, e.name, now);
  const me = s.players[e.id];
  if (!me) return 'You are not in this room.';
  switch (e.type) {
    case 'disconnect':
      me.goneSince ??= now;
      return;

    case 'leave':
      remove(s, e.id);
      tell(s, `${me.name} left for good.`);
      return;

    case 'merge': {
      const other = s.players[e.into];
      if (!other || e.into === e.id) return 'That player is no longer here.';
      if (s.clue) {
        // What either of them gave or knew, the one person did.
        if (s.clue.by === e.id) Object.assign(s.clue, { by: e.into, name: other.name });
        if (s.clue.by === e.into) other.square = null;
        else if (s.clue.knew.includes(e.id) && !s.clue.knew.includes(e.into)) s.clue.knew.push(e.into);
        s.clue.knew = s.clue.knew.filter((id) => id !== e.id && id !== s.clue!.by);
        if (s.clue.by === e.into || s.clue.knew.includes(e.into)) delete s.clue.picks[e.into];
      }
      remove(s, e.id);
      tell(s, `${me.name} is ${other.name}, on another device.`);
      return;
    }

    case 'clue': {
      const word = tidy(e.word, MAX_WORD);
      if (s.clue?.by === e.id) return 'Your clue is already on the table.';
      if (e.square !== me.square) return 'That square is no longer yours.';
      if (s.clue) return `${s.clue.name}’s clue has to be guessed first.`;
      const why = whyNotClue(s, s.guesses, e.square, e.word);
      if (why) return why;
      me.square = null;
      const same = Object.entries(s.players).filter(([, p]) => p.square === e.square);
      for (const [, p] of same) p.square = null;
      s.clue = { id: ++s.counter, by: e.id, name: me.name, square: e.square, word, knew: same.map(([id]) => id), picks: {} };
      tell(s, `${me.name} gave the clue “${word}”.${same.length ? ` ${list(same.map(([, p]) => p.name))} had the same square.` : ''}`);
      return;
    }

    case 'pick': {
      const why = whyNotGuess(s, e.id, e.clue, e.square);
      if (why) return why;
      if (e.square === null) delete s.clue!.picks[e.id];
      else s.clue!.picks[e.id] = e.square;
      return;
    }

    case 'guess': {
      const why = whyNotGuess(s, e.id, e.clue, e.square);
      if (why) return why;
      const clue = s.clue!;
      settle(s, clue, e.square, me.name);
      tell(s, `${me.name} guessed ${label(s, e.square)} for “${clue.word}”. ${e.square === clue.square ? 'Right!' : 'That was wrong, and the clue is used up.'}`, true);
      return;
    }

    case 'fillIn': {
      const { clue } = s;
      if (clue?.id !== e.clue) return 'That clue is no longer on the table.';
      if (!awaited(s, now).length) return 'Someone here can guess it.';
      settle(s, clue, clue.square, null);
      tell(s, `${me.name} filled in “${clue.word}” at ${label(s, clue.square)}, because nobody here could guess it.`, true);
      return;
    }

    case 'newGrid':
      if (e.round !== s.round) return 'Someone already started a new grid.';
      if (!SIZES.includes(e.size)) return 'That grid size is not available.';
      layOut(s, e.size);
      for (const p of Object.values(s.players)) p.square = null;
      tell(s, `${me.name} ${['dealt new word cards', 'turned the word cards', 'flipped the word cards over', 'turned the word cards'][s.turn]} for a new grid.`);
  }
}

function join(s: State, id: PlayerId, rawName: string, now: number): string | undefined {
  const name = tidy(rawName, MAX_NAME);
  if (!name) return 'Type your name first.';
  const known = s.players[id];
  const others = present(s, now).filter((other) => other !== id);
  if (others.length >= MAX_PLAYERS) return `This room is full (${MAX_PLAYERS} players).`;
  if (namesake(s, id, name)) return `There is already someone called ${name} here.`;
  if (known) {
    Object.assign(known, { name, goneSince: null });
    if (s.clue?.by === id) s.clue.name = name;
  } else {
    const longestAway = Object.entries(s.players).sort(([, a], [, b]) => (a.goneSince ?? now) - (b.goneSince ?? now))[0];
    if (Object.keys(s.players).length >= MAX_MEMBERS) remove(s, longestAway![0]);
    s.players[id] = { name, square: null, goneSince: null };
    tell(s, `${name} joined.`);
  }
}

/** Who else in the room, here or away, has the name that `id` wants to go by.
 *  (Not if they go by it already.) */
export function namesake(s: State, id: PlayerId, wanted: string): PlayerId | null {
  const same = (name: string) => name.toLowerCase() === tidy(wanted, MAX_NAME).toLowerCase();
  if (s.players[id] && same(s.players[id].name)) return null;
  const last = (other: PlayerId) => s.players[other]!.goneSince ?? Infinity;
  return Object.keys(s.players).filter((other) => other !== id && same(s.players[other]!.name)).sort((a, b) => (last(a) < last(b) ? 1 : -1))[0] ?? null;
}

/** What is wrong with a clue, if anything. `used` are the clues already
 *  guessed in this grid. */
export function whyNotClue(grid: { size: number; rows: string[]; cols: string[] }, used: { word: string }[], square: Square, text: string): string | undefined {
  const word = tidy(text, MAX_WORD);
  if (!word) return 'Type a clue first.';
  if (word.includes(' ')) return 'A clue is one word.';
  const same = (w: string) => w.toLowerCase() === word.toLowerCase();
  if (wordsOf(grid, square).some(same)) return 'The clue can’t be one of the two words themselves.';
  if (used.some((g) => same(g.word))) return `“${word}” has already been a clue in this grid.`;
}

function whyNotGuess(s: State, id: PlayerId, clueId: number, square: Square | null): string | undefined {
  const { clue } = s;
  if (clue?.id !== clueId) {
    const g = s.guesses.find((x) => x.clue === clueId);
    return g?.guesser ? `${g.guesser} guessed “${g.word}” first, and it was ${g.guess === g.square ? 'right' : 'wrong'}.` : 'That clue is gone.';
  }
  if (clue.by === id) return 'The others guess your clue.';
  if (clue.knew.includes(id)) return 'You had this square too, so the others guess it.';
  if (square === null) return;
  if (!isEmpty(s, square)) return 'That square is already filled.';
  // Nobody holds the square whose clue is out.
  if (square === s.players[id]!.square) return 'That is your own square, so this clue is for a different one.';
}

// ---- squares -------------------------------------------------------------------

/** An empty grid, with the next words: the same cards turned, or new ones
 *  once all four words of each have been used. */
function layOut(s: State, size: number) {
  if (s.cards.length === 2 * size && s.turn < TURNS - 1) s.turn++;
  else dealCards(s, 2 * size);
  s.size = size;
  const words = s.cards.map((c) => wordShown(c, s.turn));
  s.rows = words.slice(0, size);
  s.cols = words.slice(size);
  s.clue = null;
  s.guesses = [];
  s.round++;
}

function dealCards(s: State, n: number) {
  let box = CARDS.keys().filter((c) => !s.dealt.includes(c)).toArray();
  if (box.length < n) { s.dealt = []; box = [...CARDS.keys()]; }
  s.cards = Array.from({ length: n }, () => ({ card: box.splice(below(s, box.length), 1)[0]!, first: below(s, 4) }));
  s.dealt.push(...s.cards.map((c) => c.card));
  s.turn = 0;
}

const allSquares = (s: { size: number }): Square[] => [...Array(s.size ** 2).keys()];

/** Squares that haven't had a clue yet. */
export const openSquares = (s: State) => allSquares(s).filter((sq) => s.clue?.square !== sq && !s.guesses.some((g) => g.square === sq));

/** Anyone with no square and no clue out gets an open square. It may be one
 *  that others hold, but not one that everyone else holds if that can be
 *  helped, because then nobody could guess it. */
function draw(s: State, id: PlayerId, now: number) {
  const me = s.players[id]!;
  if (me.square !== null || s.clue?.by === id) return;
  const others = present(s, now).filter((other) => other !== id).map((other) => s.players[other]!.square);
  const open = openSquares(s);
  const better = open.filter((sq) => !others.length || others.some((held) => held !== sq));
  const from = better.length ? better : open;
  if (from.length) me.square = from[below(s, from.length)]!;
}

function settle(s: State, clue: Clue, guess: Square, guesser: string | null) {
  s.clue = null;
  s.guesses.push({ clue: clue.id, square: clue.square, guess, word: clue.word, name: clue.name, guesser });
}

/** When everyone else in the room held a clue's square, there is nobody to
 *  guess it. Someone away counts: they may be back in a moment to guess. */
function fillInIfEveryoneKnew(s: State) {
  const { clue } = s;
  if (!clue) return;
  const others = Object.keys(s.players).filter((id) => id !== clue.by);
  if (!others.length || !others.every((id) => clue.knew.includes(id))) return;
  settle(s, clue, clue.square, null);
  tell(s, `Everyone had ${label(s, clue.square)}, so “${clue.word}” is filled in.`, true);
}

/** Who could still guess the clue, when nobody of them is here but someone
 *  who knows the answer is. Those here can wait for them, or not. */
function awaited(s: State, now: number): PlayerId[] {
  const { clue } = s;
  if (!clue) return [];
  const here = present(s, now).filter((id) => id !== clue.by);
  if (!here.length || !here.every((id) => clue.knew.includes(id))) return [];
  return Object.keys(s.players).filter((id) => id !== clue.by && !clue.knew.includes(id));
}

function forget(s: State, now: number) {
  for (const [id, p] of Object.entries(s.players)) if (p.goneSince !== null && now - p.goneSince >= FORGOTTEN_AFTER) remove(s, id);
}

function remove(s: State, id: PlayerId) {
  delete s.players[id];
  if (s.clue) delete s.clue.picks[id];
}

/** Who is here, counting someone who dropped off only a moment ago. */
const present = (s: State, now: number) => Object.keys(s.players).filter((id) => !isAway(s.players[id]!, now));
const isAway = (p: Player, now: number) => p.goneSince !== null && now - p.goneSince >= AWAY_AFTER;
/** Nothing on it yet, as far as anyone guessing can see. */
const isEmpty = (s: State, sq: Square) => allSquares(s).includes(sq) && !s.guesses.some((g) => g.guess === g.square && g.square === sq);

export const isOver = (s: State) => !s.clue && !openSquares(s).length;

/** The row word and the column word that cross at a square. */
export const wordsOf = (s: { size: number; rows: string[]; cols: string[] }, sq: Square) => [s.rows[Math.floor(sq / s.size)]!, s.cols[sq % s.size]!] as const;

/** A square's name: its column letter and row number, as on a map. */
export const label = (s: { size: number }, sq: Square) => `${'ABCDE'[sq % s.size]}${Math.floor(sq / s.size) + 1}`;

// ---- time ------------------------------------------------------------------------

/** The next moment something changes by itself, or null if nothing will. */
export function nextChange(s: State, now: number): number | null {
  const times = Object.values(s.players)
    .flatMap((p) => (p.goneSince === null ? [] : [p.goneSince + AWAY_AFTER, p.goneSince + FORGOTTEN_AFTER]))
    .filter((t) => t > now);
  return times.length ? Math.min(...times) : null;
}

// ---- what a player sees -----------------------------------------------------------

export interface View {
  round: number;
  size: number;
  rows: string[];
  cols: string[];
  /** How often the word cards have been turned (see `State`). */
  turn: number;
  /** Squares that haven't had their guess yet. */
  left: number;
  over: boolean;
  me: { id: PlayerId; name: string; square: Square | null };
  players: { id: PlayerId; name: string; you: boolean; doing: 'thinking' | 'clue' | 'waiting' | 'away' }[];
  /** `square` only if you gave the clue, or held the same square (`youKnew`).
   *  `awaited`: those who could guess it, if none of them is here. */
  clue: { id: number; name: string; word: string; mine: boolean; youKnew: boolean; knew: string[]; awaited: string[]; square: Square | null; picks: { name: string; you: boolean; square: Square }[] } | null;
  solved: { square: Square; word: string; name: string }[];
  /** `square`, where it really went, only once the game is over. */
  missed: { square: Square | null; guess: Square; word: string; name: string }[];
  news: News[];
}

export function viewFor(s: State, id: PlayerId, now: number): View | null {
  const me = s.players[id];
  if (!me) return null;
  const over = isOver(s), c = s.clue;
  return {
    round: s.round, size: s.size, rows: s.rows, cols: s.cols, turn: s.turn, left: s.size ** 2 - s.guesses.length, over,
    me: { id, name: me.name, square: me.square },
    players: Object.entries(s.players).map(([pid, p]) => ({
      id: pid, name: p.name, you: pid === id,
      doing: isAway(p, now) ? 'away' : c?.by === pid ? 'clue' : p.square !== null ? 'thinking' : 'waiting',
    })),
    clue: c && {
      id: c.id, name: c.name, word: c.word, mine: c.by === id, youKnew: c.knew.includes(id),
      knew: c.knew.flatMap((pid) => (pid !== id && s.players[pid]?.name) || []),
      awaited: awaited(s, now).map((pid) => s.players[pid]!.name),
      square: c.by === id || c.knew.includes(id) ? c.square : null,
      picks: Object.entries(c.picks).map(([pid, square]) => ({ name: s.players[pid]!.name, you: pid === id, square })),
    },
    solved: s.guesses.filter((g) => g.guess === g.square).map(({ square, word, name }) => ({ square, word, name })),
    missed: s.guesses.filter((g) => g.guess !== g.square).map(({ square, guess, word, name }) => ({ square: over ? square : null, guess, word, name })),
    news: s.news,
  };
}

// ---- small things -------------------------------------------------------------------

function tell(s: State, text: string, result = false) {
  s.news = [...s.news, { n: ++s.counter, text, result }].slice(-NEWS_KEPT);
}

/** "Ana", "Ana and Ben", "Ana, Ben and Cy" */
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

export const tidy = (text: string, max: number) => [...text.replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();

/** A random whole number below `n` (mulberry32; its state is part of the game). */
function below(s: State, n: number): number {
  s.random = (s.random + 0x6d2b79f5) >>> 0;
  let t = s.random;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * n);
}
