import { describe, expect, test, setDefaultTimeout } from 'bun:test';
import { AWAY_AFTER, FORGOTTEN_AFTER, MAX_MEMBERS, MAX_PLAYERS, isOver, label, namesake, newRoom, nextChange, openSquares, step, viewFor, type Event, type Square, type State } from './game.ts';
import { CARDS, wordShown } from './cards.ts';
import { predict } from './predict.ts';
import { changes, factsSoFar, resultOf, turnsOf, type At, type Fact } from './record.ts';

// Many random games: seconds of work, and more on a busy machine.
setDefaultTimeout(60_000);

/** A room being played: players are known by name, and time is a number. */
class Room {
  state: State;
  now = 1_000_000;
  refused?: string;
  constructor(seed = 1, size = 5) { this.state = newRoom(seed, size); }

  do(event: Event) {
    const out = step(this.state, event, this.now);
    this.state = out.state;
    this.refused = out.refused;
    return this;
  }
  join(...names: string[]) { for (const name of names) this.do({ type: 'join', id: name, name }); return this; }
  drop(id: string) { return this.do({ type: 'disconnect', id }); }
  leave(id: string) { return this.do({ type: 'leave', id }); }
  /** (Each clue needs a new word.) */
  clue(id: string, word = this.state.guesses.length ? `from-${id}-${this.state.guesses.length}` : `from-${id}`) { return this.do({ type: 'clue', id, word, square: this.holds(id) ?? 0 }); }
  /** `id` guesses the clue `by` gave: its own square, or a wrong one. */
  guess(id: string, by: string, right = true) {
    const c = this.clueBy(by);
    const mine = [this.holds(id), this.clueBy(id)?.square];
    return this.do({ type: 'guess', id, clue: c.id, square: right ? c.square : this.empty().find((sq) => sq !== c.square && !mine.includes(sq))! });
  }
  newGrid(id: string, size = this.state.size) { return this.do({ type: 'newGrid', id, round: this.state.round, size }); }
  /** Time passes, with the server ticking whenever the game asks it to. */
  wait(ms: number) {
    const end = this.now + ms;
    for (let t; (t = nextChange(this.state, this.now)) !== null && t <= end;) { this.now = t; this.do({ type: 'tick' }); }
    this.now = end;
    return this;
  }
  /** Put `square` in players' hands, to set a scene. */
  give(square: Square, ...ids: string[]) { for (const id of ids) this.state.players[id]!.square = square; return this; }

  clueBy(by: string) { return (this.state.clue?.by === by ? this.state.clue : undefined)!; }
  holds(id: string) { return this.state.players[id]?.square ?? null; }
  see(id: string) { return viewFor(this.state, id, this.now)!; }
  /** Squares with no clue showing on them. */
  empty() { const filled = this.see(Object.keys(this.state.players)[0]!).solved.map((x) => x.square); return [...Array(this.state.size ** 2).keys()].filter((sq) => !filled.includes(sq)); }
  get headlines() { return this.state.news.map((n) => n.text); }

  /** `giver` and `guesser` play until `open` squares are left. */
  playDownTo(open: number, giver: string, guesser: string) {
    while (openSquares(this.state).length > open) {
      this.clue(giver);
      // (Filled in already if everyone else held it.)
      const c = this.clueBy(giver);
      if (c) this.guess(c.knew.includes(guesser) ? Object.keys(this.state.players).find((id) => id !== giver && !c.knew.includes(id))! : guesser, giver);
    }
    return this;
  }
}

describe('dropping in', () => {
  test('everyone holds an open square as soon as they arrive', () => {
    const r = new Room().join('Ana', 'Ben').clue('Ana').guess('Ben', 'Ana').join('Cy');
    for (const id of ['Ana', 'Ben', 'Cy']) expect(openSquares(r.state)).toContain(r.holds(id)!);
  });

  test('joining again is the same player with the same square, maybe renamed', () => {
    const r = new Room().join('Ana');
    const square = r.holds('Ana');
    r.do({ type: 'join', id: 'Ana', name: '  Ana   Maria ' });
    expect([r.holds('Ana'), r.see('Ana').me.name, r.see('Ana').players.length]).toEqual([square, 'Ana Maria', 1]);
  });

  test('a name is one person’s, here or away: nobody else can join with it, or change to it', () => {
    const r = new Room().join('Ana', 'Ben').do({ type: 'join', id: 'other', name: ' ana ' });
    expect(r.refused).toBe('There is already someone called ana here.');
    expect(r.state.players.other).toBeUndefined();
    expect(namesake(r.state, 'other', 'ANA')).toBe('Ana');
    expect(r.drop('Ana').wait(AWAY_AFTER).do({ type: 'join', id: 'Ben', name: 'Ana' }).refused).toBeDefined();
    expect(r.see('Ben').me.name).toBe('Ben');
    expect(r.join('Ana').refused).toBeUndefined();
  });

  test('two players who are one person become one, with what either of them gave, knew or voted', () => {
    // The clue of one is the clue of both, so they can't guess it.
    let r = new Room().join('Ana', 'Ana 2', 'Ben').give(1, 'Ana').give(2, 'Ana 2').give(3, 'Ben').clue('Ana 2', 'salty');
    const clue = r.state.clue!.id;
    r.do({ type: 'pick', id: 'Ana', clue, square: 7 }).do({ type: 'merge', id: 'Ana 2', into: 'Ana' });
    expect(Object.keys(r.state.players)).toEqual(['Ana', 'Ben']);
    expect(r.see('Ana').clue).toMatchObject({ mine: true, name: 'Ana', square: 2, picks: [] });
    expect(r.holds('Ana')).toBeNull();
    expect(r.headlines.at(-1)).toBe('Ana 2 is Ana, on another device.');
    // One who knew the answer still does.
    r = new Room().join('Ana', 'Ana 2', 'Ben', 'Cy').give(1, 'Ana').give(2, 'Ana 2', 'Ben').give(3, 'Cy').clue('Ben', 'salty').do({ type: 'merge', id: 'Ana 2', into: 'Ana' });
    expect([r.see('Ana').clue!.youKnew, r.state.clue!.knew]).toEqual([true, ['Ana']]);
    expect(r.do({ type: 'merge', id: 'Ana', into: 'Ana' }).refused).toBeDefined();
  });

  test('a name is needed, and a full room says so', () => {
    const r = new Room().do({ type: 'join', id: 'x', name: '   ' });
    expect(r.refused).toBe('Type your name first.');
    for (let i = 0; i < MAX_PLAYERS; i++) r.join(`P${i}`);
    expect(r.join('Late').refused).toContain('full');
  });
});

describe('clues and guesses', () => {
  test('a right guess fills the square, and the giver draws again', () => {
    const r = new Room().join('Ana', 'Ben');
    const square = r.holds('Ana')!;
    r.clue('Ana', 'salty');
    expect(r.holds('Ana')).toBeNull();
    r.guess('Ben', 'Ana');
    expect(r.see('Ben').solved).toEqual([{ square, word: 'salty', name: 'Ana' }]);
    expect(openSquares(r.state)).toContain(r.holds('Ana')!);
    expect(r.headlines.at(-1)).toBe(`Ben guessed ${label(r.state, square)} for “salty”. Right!`);
  });

  test('a wrong guess uses up the square, and only the end says which it was', () => {
    const r = new Room(3, 4).join('Ana', 'Ben', 'Cy').give(6, 'Ana').give(7, 'Ben', 'Cy');
    r.clue('Ana').guess('Ben', 'Ana', false);
    expect(r.see('Ben').missed[0]!.square).toBeNull();
    expect(r.empty()).toContain(6);
    expect(openSquares(r.state)).not.toContain(6);
    r.playDownTo(0, 'Ana', 'Ben');
    expect(r.see('Ben').over).toBe(true);
    expect(r.see('Ben').missed[0]!.square).toBe(6);
    expect(r.see('Ben').solved.length).toBe(15);
  });

  test('there is one clue on the table at a time', () => {
    const r = new Room().join('Ana', 'Ben', 'Cy').give(1, 'Ana').give(2, 'Ben').give(3, 'Cy').clue('Ana', 'salty');
    expect(r.clue('Ben', 'briny').refused).toBe('Ana’s clue has to be guessed first.');
    expect(r.see('Cy').clue!.word).toBe('salty');
    expect(r.holds('Ben')).toBe(2); // and keeps the square for the next turn
    expect(r.guess('Cy', 'Ana').clue('Ben', 'briny').see('Cy').clue!.word).toBe('briny');
  });

  test('a clue is final: whoever gave it can’t give another until it is guessed', () => {
    const r = new Room().join('Ana', 'Ben').give(1, 'Ana').give(2, 'Ben').clue('Ana', 'salty');
    expect(r.do({ type: 'clue', id: 'Ana', square: 1, word: 'briny' }).refused).toBe('Your clue is already on the table.');
    expect(r.see('Ben').clue!.word).toBe('salty');
  });

  test('nobody guesses their own clue', () => {
    const r = new Room().join('Ana', 'Ben').clue('Ana').guess('Ana', 'Ana');
    expect(r.refused).toBe('The others guess your clue.');
    expect(r.state.clue).not.toBeNull();
  });

  test('of two guesses at the same moment, only the first counts', () => {
    const r = new Room().join('Ana', 'Ben', 'Cy').give(4, 'Ana').give(5, 'Ben', 'Cy').clue('Ana');
    const late: Event = { type: 'guess', id: 'Cy', clue: r.clueBy('Ana').id, square: 0 };
    r.guess('Ben', 'Ana').do(late);
    expect(r.refused).toBe('Ben guessed “from-Ana” first, and it was right.');
    expect(r.state.guesses.length).toBe(1);
  });

  test('a filled square cannot be guessed or picked again', () => {
    const r = new Room().join('Ana', 'Ben').clue('Ana').guess('Ben', 'Ana');
    const filled = r.see('Ben').solved[0]!.square;
    r.clue('Ana', 'again');
    const clue = r.clueBy('Ana').id;
    expect(r.do({ type: 'guess', id: 'Ben', clue, square: filled }).refused).toContain('already filled');
    expect(r.do({ type: 'pick', id: 'Ben', clue, square: filled }).refused).toContain('already filled');
    expect(r.do({ type: 'guess', id: 'Ben', clue, square: 99 }).refused).toBeDefined();
  });

  test('everyone sees where the others think a clue goes', () => {
    const r = new Room().join('Ana', 'Ben', 'Cy').give(4, 'Ana').give(5, 'Ben', 'Cy').clue('Ana');
    const clue = r.clueBy('Ana').id;
    r.do({ type: 'pick', id: 'Ben', clue, square: 7 }).do({ type: 'pick', id: 'Cy', clue, square: 8 }).do({ type: 'pick', id: 'Ben', clue, square: 9 });
    expect(r.see('Ana').clue!.picks).toEqual([{ name: 'Ben', you: false, square: 9 }, { name: 'Cy', you: false, square: 8 }]);
    r.do({ type: 'pick', id: 'Cy', clue, square: null });
    expect(r.see('Ana').clue!.picks.length).toBe(1);
  });

  test('a clue is one word, and not one of the two it links', () => {
    const r = new Room().join('Ana').give(7, 'Ana');
    expect(r.clue('Ana', 'two words').refused).toBe('A clue is one word.');
    for (const w of [r.state.rows[1]!, r.state.cols[2]!]) if (!w.includes(' ')) expect(r.clue('Ana', w.toUpperCase()).refused).toContain('can’t be one of the two words');
    expect(r.clue('Ana', ' fine ').clueBy('Ana').word).toBe('fine');
  });

  test('a clue is not used twice in one grid, whether it was guessed right or wrong', () => {
    const r = new Room().join('Ana', 'Ben').give(4, 'Ana').give(5, 'Ben').clue('Ana', 'salty').guess('Ben', 'Ana');
    expect(r.clue('Ben', 'Salty').refused).toBe('“Salty” has already been a clue in this grid.');
    r.clue('Ben', 'briny').guess('Ana', 'Ben', false);
    expect(r.clue('Ana', 'briny').refused).toContain('already been a clue');
    expect(r.newGrid('Ben').clue('Ana', 'salty').refused).toBeUndefined();
  });

  test('nobody can spend a guess on a square they hold themselves', () => {
    const r = new Room().join('Ana', 'Ben').give(4, 'Ana').give(5, 'Ben').clue('Ana');
    const c = r.clueBy('Ana'), own = 'That is your own square, so this clue is for a different one.';
    expect(r.do({ type: 'pick', id: 'Ben', clue: c.id, square: 5 }).refused).toBe(own);
    expect(r.do({ type: 'guess', id: 'Ben', clue: c.id, square: 5 }).refused).toBe(own);
  });
});

describe('holding the same square', () => {
  /** Ana and Ben both hold square 7. Cy holds another. */
  const same = () => new Room().join('Ana', 'Ben', 'Cy').give(7, 'Ana', 'Ben').give(8, 'Cy');

  test('happens, and nobody is told until someone gives a clue', () => {
    const shared = Array.from({ length: 60 }, (_, seed) => new Room(seed, 4).join('Ana', 'Ben', 'Cy')).filter((r) => new Set(['Ana', 'Ben', 'Cy'].map((id) => r.holds(id))).size < 3);
    expect(shared.length).toBeGreaterThan(2);
    const r = same();
    const before = r.see('Ana');
    expect(r.give(9, 'Ben').see('Ana')).toEqual(before);
  });

  test('the first clue takes it, and the other person draws again', () => {
    const r = same().clue('Ana', 'salty');
    expect(r.clueBy('Ana').square).toBe(7);
    expect(openSquares(r.state)).toContain(r.holds('Ben')!);
    expect(r.headlines.at(-1)).toBe('Ana gave the clue “salty”. Ben had the same square.');
  });

  test('someone who held it knows the answer, so they leave the guess to the others', () => {
    const r = same().clue('Ana');
    expect(r.see('Ben').clue).toMatchObject({ youKnew: true, square: 7 });
    expect(r.see('Cy').clue).toMatchObject({ youKnew: false, knew: ['Ben'], square: null });
    const no = 'You had this square too, so the others guess it.';
    expect(r.guess('Ben', 'Ana').refused).toBe(no);
    expect(r.do({ type: 'pick', id: 'Ben', clue: r.clueBy('Ana').id, square: 7 }).refused).toBe(no);
    expect(r.leave('Ben').join('Ben').guess('Ben', 'Ana').refused).toBe(no);
    expect(r.guess('Cy', 'Ana').see('Cy').solved.length).toBe(1);
  });

  test('a clue written for a square that was just taken does not land on the next one', () => {
    const r = same().clue('Ana', 'salty').do({ type: 'clue', id: 'Ben', square: 7, word: 'briny' });
    expect(r.refused).toBe('That square is no longer yours.');
    expect(r.state.clue).not.toBeNull();
  });

  test('if everyone else held it, nobody is left to guess, so it is filled in', () => {
    const r = new Room().join('Ana', 'Ben').give(7, 'Ana', 'Ben').clue('Ana', 'salty');
    expect(r.see('Ben').solved).toEqual([{ square: 7, word: 'salty', name: 'Ana' }]);
    expect(r.headlines.at(-1)).toBe('Everyone had C2, so “salty” is filled in.');
    for (const id of ['Ana', 'Ben']) expect(openSquares(r.state)).toContain(r.holds(id)!);
  });

  test('someone away who could guess is waited for, unless those here choose to fill it in', () => {
    const fill = (r: Room, id: string) => r.do({ type: 'fillIn', id, clue: r.state.clue!.id });
    let r = same().clue('Ana', 'salty');
    expect(fill(r, 'Ana').refused).toBe('Someone here can guess it.');
    r.drop('Cy').wait(60 * 60_000);
    expect(r.see('Ben').clue).toMatchObject({ word: 'salty', awaited: ['Cy'] });
    // Back again, Cy can guess as if nothing had happened.
    expect(r.join('Cy').see('Ana').clue!.awaited).toEqual([]);
    expect(fill(r, 'Ben').refused).toBeDefined();
    expect(r.guess('Cy', 'Ana').see('Cy').solved.length).toBe(1);

    r = same().clue('Ana', 'salty').drop('Cy').wait(AWAY_AFTER);
    expect(fill(r, 'Ben').see('Ana').solved.length).toBe(1);
    expect(r.headlines.at(-1)).toBe('Ben filled in “salty” at C2, because nobody here could guess it.');

    // Whoever leaves for good is not waited for.
    expect(same().clue('Ana', 'salty').leave('Cy').see('Ana').solved.length).toBe(1);
    // Alone, you wait: everyone else can still guess.
    expect(new Room().join('Ana', 'Ben').give(1, 'Ana').give(2, 'Ben').clue('Ana').drop('Ben').wait(AWAY_AFTER).see('Ana').clue!.awaited).toEqual([]);
  });

  test('with two players it only happens when the last square is all there is', () => {
    for (let seed = 0; seed < 40; seed++) {
      const r = new Room(seed, 4).join('Ana', 'Ben');
      for (let open = 16; open > 1; open--) {
        expect(r.holds('Ana')).not.toBe(r.holds('Ben'));
        const giver = open % 3 ? 'Ana' : 'Ben';
        r.clue(giver);
        if (r.clueBy(giver)) r.guess(giver === 'Ana' ? 'Ben' : 'Ana', giver);
      }
      expect(r.holds('Ana')).toBe(r.holds('Ben'));
      expect(r.clue('Ben').see('Ana').over).toBe(true);
    }
  });

  test('alone in a room, your clue waits for someone to arrive', () => {
    const r = new Room().join('Ana').clue('Ana');
    expect(r.see('Ana').clue).not.toBeNull();
    expect(r.join('Ben').guess('Ben', 'Ana').see('Ana').solved.length).toBe(1);
  });
});

describe('leaving', () => {
  test('a short disconnection changes nothing', () => {
    const r = new Room().join('Ana', 'Ben');
    const [square, before] = [r.holds('Ana'), r.see('Ben')];
    r.drop('Ana').wait(AWAY_AFTER - 1);
    expect(r.see('Ben')).toEqual(before);
    r.join('Ana').wait(FORGOTTEN_AFTER * 2);
    expect(r.holds('Ana')).toBe(square);
    expect(r.see('Ben').players[0]!.doing).toBe('thinking');
  });

  test('someone away keeps their place, and comes back to the same square and clue', () => {
    const r = new Room().join('Ana', 'Ben', 'Cy').give(4, 'Ana').give(5, 'Ben').give(6, 'Cy').clue('Cy', 'salty');
    r.drop('Ana').drop('Cy').wait(AWAY_AFTER);
    expect(r.see('Ben').players.map((p) => p.doing)).toEqual(['away', 'thinking', 'away']);
    r.wait(FORGOTTEN_AFTER / 2).join('Ana', 'Cy');
    expect(r.holds('Ana')).toBe(4);
    expect(r.see('Cy').clue).toMatchObject({ mine: true, word: 'salty' });
  });

  test('someone away whose square was taken holds another when they come back', () => {
    const r = new Room().join('Ana', 'Ben', 'Cy').give(4, 'Ana', 'Ben').give(6, 'Cy').drop('Ana').wait(AWAY_AFTER).clue('Ben').guess('Cy', 'Ben').join('Ana');
    expect(openSquares(r.state)).toContain(r.holds('Ana')!);
  });

  test('leaving for good is different: they give up their place at once', () => {
    const r = new Room().join('Ana', 'Ben').leave('Ana');
    expect(r.see('Ben').players.map((p) => p.name)).toEqual(['Ben']);
    expect(r.headlines.at(-1)).toBe('Ana left for good.');
    expect(r.see('Ana')).toBeNull();
  });

  test('a room does not fill up with people who are away', () => {
    const r = new Room();
    for (let i = 0; i < 100; i++) { r.join(`P${i}`); expect(r.refused).toBeUndefined(); r.wait(1000).drop(`P${i}`).wait(AWAY_AFTER); }
    expect(Object.keys(r.state.players).length).toBe(MAX_MEMBERS);
    expect(r.state.players.P99).toBeDefined(); // the ones away longest make room
    expect(r.state.players.P0).toBeUndefined();
    r.wait(FORGOTTEN_AFTER).join('Ana');
    expect(Object.keys(r.state.players)).toEqual(['Ana']);
  });

  test('someone who is gone never holds up the game', () => {
    const r = new Room().join('Ana', 'Ben', 'Cy', 'Dee').drop('Cy').drop('Dee').wait(AWAY_AFTER);
    while (!isOver(r.state)) { r.clue('Ana'); if (r.clueBy('Ana')) r.guess('Ben', 'Ana'); }
    expect(r.now).toBe(1_000_000 + AWAY_AFTER); // nobody had to wait for them to leave
    expect(isOver(r.state)).toBe(true);
  });

  test('a clue can still be guessed after its player leaves', () => {
    const r = new Room().join('Ana', 'Ben').clue('Ana').leave('Ana');
    expect(r.see('Ana')).toBeNull();
    expect(r.guess('Ben', 'Ana').see('Ben').solved.length).toBe(1);
  });

  test('coming back to your own open clue, you wait for it to be guessed', () => {
    const r = new Room().join('Ana', 'Ben').clue('Ana').leave('Ana').join('Ana');
    expect(r.holds('Ana')).toBeNull();
    expect(r.see('Ana').clue!.mine).toBe(true);
    expect(r.guess('Ben', 'Ana').holds('Ana')).not.toBeNull();
  });
});

describe('the end, and a new grid', () => {
  test('with every square taken, the last clue is still guessed before it is over', () => {
    const r = new Room(2, 4).join('Ana', 'Ben').playDownTo(2, 'Ana', 'Ben').clue('Ana').guess('Ben', 'Ana').join('Cy').drop('Ben').wait(AWAY_AFTER);
    r.give(openSquares(r.state)[0]!, 'Ana');
    r.state.players.Cy!.square = null; // as if Cy had come for the last clue
    r.clue('Ana');
    expect(r.see('Cy')).toMatchObject({ over: false, left: 1, me: { square: null } });
    expect(r.guess('Cy', 'Ana').see('Ana').over).toBe(true);
  });

  test('a new grid has new words and a square for everyone, at any time', () => {
    const r = new Room().join('Ana', 'Ben').clue('Ana');
    const words = [...r.state.rows, ...r.state.cols];
    r.newGrid('Ben', 4);
    expect(r.see('Ana')).toMatchObject({ round: 2, size: 4, left: 16, clue: null, solved: [], missed: [] });
    for (const id of ['Ana', 'Ben']) expect(openSquares(r.state)).toContain(r.holds(id)!);
    for (const w of [...r.state.rows, ...r.state.cols]) expect(words).not.toContain(w);
  });

  test('two people pressing at once deal one grid', () => {
    const r = new Room().join('Ana', 'Ben');
    const press = (id: string): Event => ({ type: 'newGrid', id, round: 1, size: 5 });
    r.do(press('Ana')).do(press('Ben'));
    expect([r.state.round, r.refused]).toEqual([2, 'Someone already started a new grid.']);
  });

});

describe('the word cards', () => {
  const words = (r: Room) => [...r.state.rows, ...r.state.cols];
  const places = (r: Room) => r.state.cards.map((c) => c.card);

  test('a card gives its four words: as laid, upside down, flipped, upside down again', () => {
    const { front, back } = CARDS[3]!;
    const shown = (first: number) => [0, 1, 2, 3].map((turn) => wordShown({ card: 3, first }, turn));
    expect(shown(0)).toEqual([front[0], front[1], back[0], back[1]]);
    expect(shown(1)).toEqual([front[1], front[0], back[1], back[0]]);
    expect(shown(2)).toEqual([back[0], back[1], front[0], front[1]]);
    expect(shown(3)).toEqual([back[1], back[0], front[1], front[0]]);
  });

  test('the same cards stay in their places for four grids, then new ones are dealt', () => {
    const r = new Room().join('Ana');
    const first = places(r), seen = [words(r)];
    for (let i = 0; i < 3; i++) { r.newGrid('Ana'); expect(places(r)).toEqual(first); seen.push(words(r)); }
    first.forEach((card, place) => {
      const { front, back } = CARDS[card]!;
      expect(seen.map((w) => w[place]!).sort()).toEqual([...front, ...back].sort());
    });
    r.newGrid('Ana');
    for (const card of places(r)) expect(first).not.toContain(card);
  });

  test('the whole box is played, twenty grids without a repeated word, before it is shuffled', () => {
    const r = new Room().join('Ana');
    const seen = new Set(words(r));
    for (let i = 1; i < 20; i++) { r.newGrid('Ana'); for (const w of words(r)) seen.add(w); }
    expect(seen.size).toBe(200);
    expect(new Set(places(r.newGrid('Ana'))).size).toBe(10);
  });

  test('another grid size needs another number of cards, so they are dealt again', () => {
    const r = new Room().join('Ana');
    const before = places(r);
    r.newGrid('Ana', 4);
    expect([places(r).length, r.see('Ana').turn]).toEqual([8, 0]);
    for (const card of places(r)) expect(before).not.toContain(card);
  });

  test('every card in the box has four different words, and none is on two cards', () => {
    expect(CARDS.length).toBe(50);
    expect(new Set(CARDS.flatMap((c) => [...c.front, ...c.back])).size).toBe(200);
  });
});

describe('always', () => {
  const NAMES = ['Ana', 'Ben', 'Cy', 'Dee'];

  /** Play `steps` random moves, calling `check` after each. */
  function chaos(seed: number, steps: number, check: (r: Room) => void) {
    const r = new Room(seed, seed % 2 ? 4 : 5);
    let x = seed * 7919 + 1;
    const pick = (n: number) => { x = (x * 48271) % 2147483647; return x % n; };
    for (let i = 0; i < steps; i++) {
      const id = NAMES[pick(4)]!, other = NAMES[pick(4)]!, what = pick(40);
      if (what < 6) r.join(id);
      else if (what < 9) r.drop(id);
      else if (what < 10) pick(2) ? r.leave(id) : r.do({ type: 'merge', id, into: other });
      else if (what < 20) r.clue(id);
      else if (what < 22 && r.state.clue) r.do({ type: 'fillIn', id, clue: r.state.clue.id });
      else if (what < 32 && r.clueBy(other) && r.state.players[id]) r.guess(id, other, pick(3) > 0);
      else if (what < 35 && r.clueBy(other)) r.do({ type: 'pick', id, clue: r.clueBy(other).id, square: pick(30) });
      else if (what < 39) r.wait([100, AWAY_AFTER, FORGOTTEN_AFTER][pick(3)]!);
      else if (pick(6) === 0) r.newGrid(id, [4, 5][pick(2)]!);
      check(r);
    }
    return r;
  }

  test('each square gets one clue, and everyone free to play holds an open one', () => {
    for (let seed = 1; seed <= 150; seed++) chaos(seed, 200, ({ state: s }) => {
      const open = openSquares(s);
      const used = [...(s.clue ? [s.clue] : []), ...s.guesses].map((c) => c.square);
      expect([...open, ...used].sort((a, b) => a - b)).toEqual([...Array(s.size ** 2).keys()]);
      for (const [id, p] of Object.entries(s.players)) {
        if (s.clue?.by === id || !open.length) expect(p.square).toBeNull();
        else expect(open).toContain(p.square!);
      }
    });
  });

  /** Moves that someone who is here could make now: give a clue, or guess one. */
  const moves = (s: State, now: number) => movesOf(s, (id) => !step(s, { type: 'fillIn', id, clue: s.clue!.id }, now).refused);
  const movesOf = ({ players, clue }: State, canFillIn: (id: string) => boolean) => Object.entries(players).filter(([, p]) => p.goneSince === null).flatMap(([id, p]) => (
    clue ? (clue.by !== id && !clue.knew.includes(id) ? ['guess'] : canFillIn(id) ? ['fillIn'] : []) : p.square !== null ? ['clue'] : []));

  test('nobody is ever stuck: with two people here, one of them always has a move', () => {
    let seen = 0;
    for (let seed = 1; seed <= 150; seed++) chaos(seed, 150, (r) => {
      // Once anyone who has just dropped off counts as away.
      const s = structuredClone(r.state);
      const later = step(s, { type: 'tick' }, r.now + AWAY_AFTER).state;
      const here = Object.values(later.players).filter((p) => p.goneSince === null).length;
      if (isOver(later) || here < 2) return;
      seen++;
      if (!moves(later, r.now + AWAY_AFTER).length) throw new Error(`stuck: ${JSON.stringify(later)}`);
    });
    expect(seen).toBeGreaterThan(5_000);
  });

  test('alone, you have a move too, until your own clue is all that is left to do', () => {
    for (let seed = 1; seed <= 200; seed++) chaos(seed, 150, ({ state, now }) => {
      const s = step(state, { type: 'tick' }, now + AWAY_AFTER).state;
      const here = Object.entries(s.players).filter(([, p]) => p.goneSince === null);
      if (isOver(s) || here.length !== 1 || s.clue?.by === here[0]![0]) return;
      expect(moves(s, now + AWAY_AFTER)).not.toBeEmpty();
    });
  });

  test('every clue and guess brings the end nearer, and nothing undoes one', () => {
    const toGo = (s: State) => 2 * openSquares(s).length + (s.clue ? 1 : 0);
    for (let seed = 1; seed <= 150; seed++) {
      let before = { round: 0, toGo: 0 };
      chaos(seed, 200, ({ state: s }) => {
        const now = { round: s.round, toGo: toGo(s) };
        if (now.round === before.round) expect(now.toGo).toBeLessThanOrEqual(before.toGo);
        before = now;
      });
    }
  });

  test('whatever happened, whoever is here can play to the end', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const r = chaos(seed, 120, () => {}).join('Ana', 'Ben').drop('Cy').drop('Dee').wait(FORGOTTEN_AFTER);
      for (let i = 0; i < 80 && !isOver(r.state); i++) {
        const c = r.state.clue;
        if (c) r.do({ type: 'guess', id: ['Ana', 'Ben'].find((id) => id !== c.by && !c.knew.includes(id))!, clue: c.id, square: c.square });
        else r.clue('Ana');
      }
      expect(isOver(r.state)).toBe(true);
    }
  });

  test('a screen never depends on a square its player should not know', () => {
    // Change every secret. If the view stays the same, it gives nothing away.
    for (let seed = 1; seed <= 60; seed++) chaos(seed, 120, ({ state, now }) => {
      if (isOver(state)) return;
      for (const id of Object.keys(state.players)) {
        const s = structuredClone(state);
        for (const [pid, p] of Object.entries(s.players)) if (pid !== id && p.square !== null) p.square = (p.square + 1) % s.size ** 2;
        // Trade squares among the clues and wrong guesses this player can't place.
        const hidden = [...(s.clue && s.clue.by !== id && !s.clue.knew.includes(id) ? [s.clue] : []), ...s.guesses.filter((g) => g.guess !== g.square)];
        const squares = hidden.map((h) => h.square);
        const traded = squares.map((_, i) => squares[(i + 1) % squares.length]!);
        if (hidden.every((h, i) => !('guess' in h) || h.guess !== traded[i])) hidden.forEach((h, i) => { h.square = traded[i]!; });
        expect(viewFor(s, id, now)).toEqual(viewFor(state, id, now));
      }
    });
  });

  test('the page’s guess at its next screen is what the server then sends', () => {
    let right = 0, refused = 0;
    for (let seed = 1; seed <= 40; seed++) chaos(seed, 100, (r) => {
      for (const id of Object.keys(r.state.players)) {
        const view = viewFor(r.state, id, r.now)!, sq = (seed * 7 + r.state.counter) % (r.state.size ** 2);
        for (const clue of view.clue ? [view.clue] : []) {
          const pick = { type: 'pick', clue: clue.id, square: sq } as const;
          const out = step(r.state, { ...pick, id }, r.now);
          expect(predict(view, pick)).toEqual(viewFor(out.state, id, r.now)!);
          out.refused ? refused++ : right++;
        }
        const square = view.me.square ?? view.clue?.square;
        if (square == null) continue;
        for (const word of ['fresh', 'two words', '', view.rows[Math.floor(square / view.size)]!]) {
          const out = step(r.state, { type: 'clue', id, square, word }, r.now), after = viewFor(out.state, id, r.now)!;
          const guess = predict(view, { type: 'clue', square, word });
          if (out.refused) { expect(guess).toEqual(view); refused++; continue; }
          const own = (v: typeof after) => (v.clue?.mine ? [v.clue] : []).map(({ id: _, knew: __, ...c }) => c);
          // (Unless everyone else turned out to hold it: only the server knows that.)
          if (own(after).length) { expect(own(guess)).toEqual(own(after)); expect(guess.me).toEqual(after.me); right++; }
        }
      }
    });
    expect(right).toBeGreaterThan(1_000);
    expect(refused).toBeGreaterThan(1_000);
  });

  test('a refused move changes nothing, and no move alters the state it was given', () => {
    const r = new Room().join('Ana', 'Ben');
    const before = structuredClone(r.state);
    expect(step(r.state, { type: 'guess', id: 'Ana', clue: 99, square: 1 }, r.now).state).toBe(r.state);
    step(r.state, { type: 'clue', id: 'Ana', square: r.holds('Ana')!, word: 'x' }, r.now);
    expect(r.state).toEqual(before);
  });

  test('the same seed and moves give the same game', () => {
    expect(chaos(9, 200, () => {}).state).toEqual(chaos(9, 200, () => {}).state);
  });
});

describe('the record', () => {
  /** Play while keeping the record, as the server does. */
  class Recorded extends Room {
    facts: At<Fact>[] = factsSoFar(this.state).map((f) => ({ ...f, at: this.now }));
    override do(event: Event) {
      const before = this.state;
      super.do(event);
      const facts = before.round === this.state.round ? changes(before, this.state) : ((this.facts = []), factsSoFar(this.state));
      this.facts.push(...facts.map((f) => ({ ...f, at: this.now })));
      return this;
    }
  }

  test('a clue’s whole story can be read back: who held it, each vote, and the guess', () => {
    const r = new Recorded().join('Ana', 'Ben', 'Cy', 'Dee').give(7, 'Ana', 'Dee').give(8, 'Ben').give(9, 'Cy');
    r.clue('Ana', 'salty');
    const pick = (id: string, square: Square | null) => { r.wait(1000); r.do({ type: 'pick', id, clue: r.clueBy('Ana').id, square }); };
    pick('Ben', 3); pick('Cy', 4); pick('Ben', 7); pick('Cy', null);
    r.wait(2000).guess('Ben', 'Ana');
    const [turn, ...rest] = turnsOf(r.facts);
    expect(rest).toEqual([]);
    expect(turn).toMatchObject({ name: 'Ana', word: 'salty', square: 7, same: ['Dee'], end: 'guessed', guess: { name: 'Ben', square: 7, right: true }, standing: [{ name: 'Ben', square: 7 }] });
    expect(turn!.votes.map((v) => [v.name, v.square])).toEqual([['Ben', 3], ['Cy', 4], ['Ben', 7], ['Cy', null]]);
    expect(turn!.to! - turn!.from).toBe(6000);
  });

  test('the record of a clue from when it could be changed or taken back can still be read', () => {
    const clue = { type: 'clue', who: 'a', name: 'Ana', square: 7, word: 'slaty', same: [] as string[] } as const;
    const turns = turnsOf([{ ...clue, at: 1 }, { type: 'vote', who: 'b', name: 'Ben', square: 3, at: 2 }, { type: 'changed', word: 'salty', at: 3 }, { type: 'takenBack', at: 4 }]);
    expect(turns).toMatchObject([{ word: 'salty', was: ['slaty'], standing: [], end: 'taken back', to: 4 }]);
  });

  test('clues filled in or never guessed are all there', () => {
    const r = new Recorded().join('Ana', 'Ben').give(5, 'Ana', 'Ben').clue('Ben', 'twin').give(6, 'Ana').give(7, 'Ben').clue('Ana', 'last');
    expect(turnsOf(r.facts).map((t) => [t.word, t.end, t.same])).toEqual([['twin', 'filled', ['Ana']], ['last', 'never guessed', []]]);
    expect(resultOf(r.facts, 5)).toEqual({ right: 1, guessed: 1, over: false, players: ['Ana', 'Ben'] });
  });

  test('whatever happens, the record tells the same story as the game', () => {
    const names = ['Ana', 'Ben', 'Cy', 'Dee'];
    for (let seed = 1; seed <= 120; seed++) {
      const r = new Recorded(seed, seed % 2 ? 4 : 5);
      let x = seed * 104729 + 1;
      const pick = (n: number) => { x = (x * 48271) % 2147483647; return x % n; };
      for (let i = 0; i < 200; i++) {
        const id = names[pick(4)]!, what = pick(30), c = r.state.clue;
        if (what < 5) r.join(id); else if (what < 7) r.drop(id); else if (what < 8) r.leave(id); else if (what < 15) r.clue(id, `w${i}`);
        else if (what < 20 && c) r.do({ type: 'pick', id, clue: c.id, square: pick(5) ? pick(16) : null });
        else if (what < 26 && c) r.do({ type: 'guess', id, clue: c.id, square: pick(3) ? c.square : pick(16) });
        else if (what < 28) r.wait([100, AWAY_AFTER, FORGOTTEN_AFTER][pick(3)]!);
        else if (what === 28 && pick(4) === 0) r.newGrid(id);
        const turns = turnsOf(r.facts), s = r.state, now = turns.at(-1);
        expect(turns.filter((t) => t.end === 'guessed' || t.end === 'filled').map((t) => [t.word, t.name, t.square, t.guess?.square ?? t.square, t.guess?.name ?? null])).toEqual(s.guesses.map((g) => [g.word, g.name, g.square, g.guess, g.guesser]));
        if (s.clue) expect([now!.word, now!.square, now!.end, now!.standing.map((v) => v.square).sort()]).toEqual([s.clue.word, s.clue.square, 'never guessed', Object.entries(s.clue.picks).map(([, sq]) => sq).sort()]);
        else expect(now?.end).not.toBe('never guessed');
        expect(resultOf(r.facts, s.size).over).toBe(isOver(s));
      }
    }
  });
});
