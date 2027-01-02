// Looking back: the grids played in a room, and any one of them clue by clue.
// At each clue you can guess for yourself before seeing what the group did.
import { useEffect, useState } from 'preact/hooks';
import { label, wordsOf, type Square } from '../core/game.ts';
import { turnsOf, type GridRecord, type PastGrid, type Turn } from '../core/record.ts';
import { Board, Tile } from './board.tsx';
import { Word } from './clue.tsx';
import { pastUrl } from './device.ts';

function useFetched<T>(url: string): T | 'failed' | null {
  const [got, setGot] = useState<T | 'failed' | null>(null);
  useEffect(() => {
    let current = true;
    setGot(null);
    fetch(url).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).then((x) => { if (current) setGot(x); }, () => { if (current) setGot('failed'); });
    return () => { current = false; };
  }, [url]);
  return got;
}

const day = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const people = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const Back = ({ room }: { room: string }) => <a href={`#${room}`}>Go to the room</a>;
const Nothing = ({ room, children }: { room: string; children: string }) => <main class="past"><p>{children}</p><Back room={room} /></main>;

export function PastGrids({ room, last }: { room: string; last: boolean }) {
  const grids = useFetched<PastGrid[]>(pastUrl(room));
  const open = last && Array.isArray(grids) ? grids[0] : undefined;
  useEffect(() => { if (open) location.replace(`#${room}/past/${open.id}`); }, [open]);
  if (!grids || open) return <main class="arriving"><p class="patient">Finding past grids…</p></main>;
  if (grids === 'failed') return <Nothing room={room}>The past grids could not be fetched. Check your connection and try again.</Nothing>;
  return (
    <main class="past">
      <header><h1>Past grids in {room}</h1><Back room={room} /></header>
      {!grids.length && <p>A grid is listed here once it is finished, or once the next one is started.</p>}
      <ul class="grids">{grids.map((g) => (
        <li key={g.id}><a href={`#${room}/past/${g.id}`}>
          <b>{g.right} of {g.over ? g.size ** 2 : g.guessed}</b>
          <span>{day(g.started)}<br />{people(g.players)}{!g.over && `. Stopped with ${g.size ** 2 - g.guessed} squares left.`}</span>
        </a></li>
      ))}</ul>
    </main>
  );
}

/** What you guessed, kept on this device so you can stop and come back. */
const key = (room: string, id: number) => `griddy:review:${room}:${id}`;
const load = (k: string): (Square | null)[] => { try { return JSON.parse(localStorage.getItem(k) ?? '[]'); } catch { return []; } };

export function Review({ room, id }: { room: string; id: number }) {
  const grid = useFetched<GridRecord>(pastUrl(room, id));
  if (!grid) return <main class="arriving"><p class="patient">Opening the grid…</p></main>;
  if (grid === 'failed') return <Nothing room={room}>This grid could not be found. It may still be being played.</Nothing>;
  return <Replay key={id} room={room} grid={grid} />;
}

function Replay({ room, grid }: { room: string; grid: GridRecord }) {
  const turns = turnsOf(grid.facts).filter((t) => t.end !== 'taken back');
  const k = key(room, grid.id);
  // One entry for each clue already seen: your guess, or null if you asked for the answer.
  const [mine, setMine] = useState(() => load(k).slice(0, turns.length));
  const [at, setAt] = useState(() => Math.min(load(k).length, turns.length));
  const keep = (guesses: (Square | null)[]) => { setMine(guesses); try { localStorage.setItem(k, JSON.stringify(guesses)); } catch { /* private browsing */ } };

  const turn = turns[at], shown = at < mine.length, yours = mine[at] ?? null;
  const answer = (square: Square | null) => { if (turn && !shown) keep([...mine, square]); };
  const go = (to: number) => { setAt(Math.max(0, Math.min(turns.length, to))); scrollTo({ top: 0 }); };
  const before = turns.slice(0, at);
  const filled = (sq: Square) => before.find((t) => t.square === sq && settled(t));

  return (
    <main class="game review" style={{ '--n': grid.size }}>
      <header>
        <h1>{day(grid.started)}</h1>
        <p>{turn ? `Clue ${at + 1} of ${turns.length}` : `${turns.length} clues`}</p>
        <div class="line"><a class="button" href={`#${room}/past`}>All past grids</a></div>
      </header>
      <Board rows={grid.rows} cols={grid.cols} crossing={turn && shown ? turn.square : null}>
        {Array.from({ length: grid.size ** 2 }, (_, sq) => {
          const name = label(grid, sq), old = filled(sq), now = turn && shown && turn.square === sq ? turn : null;
          const t = old ?? now, [a, b] = wordsOf(grid, sq);
          const votes = turn && shown && !t ? [...(yours === sq ? ['You'] : []), ...turn.standing.filter((v) => v.square === sq).map((v) => v.name)] : [];
          return (
            <button key={sq} class={`square ${now ? 'right' : ''} ${turn?.guess && shown && !turn.guess.right && turn.guess.square === sq ? 'theirs' : ''}`} data-square={name} disabled={!turn || shown || !!old} onClick={() => answer(sq)}
              aria-label={`${name}, ${a} and ${b}${t ? `: ${t.word}` : ''}`}>
              {t ? <Tile name={name} word={t.word} missed={t.guess?.right === false || t.end === 'never guessed'} />
                : votes.length > 0 && <span class="votes">{votes.slice(0, 3).map((n) => <i key={n}>{n}</i>)}</span>}
            </button>
          );
        })}
      </Board>
      <section class="panel">
        {turn ? (
          <section key={at} class="clue">
            <h2><small>{turn.name}’s clue</small><Word text={turn.word} /></h2>
            {shown ? <Answer grid={grid} turn={turn} yours={yours} /> : <p>Where would you have put it? Tap a square.</p>}
          </section>
        ) : <Ending grid={grid} turns={turns} mine={mine} again={() => { keep([]); go(0); }} />}
        <div class="line steps">
          <button disabled={at === 0} onClick={() => go(at - 1)}>Back</button>
          {turn && (shown ? <button class="primary" onClick={() => go(at + 1)}>{at + 1 < turns.length ? 'Next clue' : 'See how it went'}</button> : <button onClick={() => answer(null)}>Show the answer</button>)}
        </div>
      </section>
    </main>
  );
}

const settled = (t: Turn) => t.end === 'guessed' || t.end === 'filled';

function Answer({ grid, turn, yours }: { grid: GridRecord; turn: Turn; yours: Square | null }) {
  const at = (sq: Square) => <b>{label(grid, sq)}</b>, [row, col] = wordsOf(grid, turn.square);
  const seconds = Math.round(((turn.to ?? turn.from) - turn.from) / 1000);
  const moved = turn.votes.filter((v) => v.square !== null && !turn.standing.some((s) => s.name === v.name && s.square === v.square));
  return (
    <div class="answer">
      <p class="verdict">{yours !== null && (yours === turn.square ? 'You got it. ' : <>You said {at(yours)}. </>)}It was {at(turn.square)}, <mark class="across">{row}</mark> and <mark class="down">{col}</mark>.</p>
      {turn.was.length > 0 && <p>{turn.name} first wrote {people(turn.was.map((w) => `“${w}”`))}.</p>}
      {turn.same.length > 0 && <p>{people(turn.same)} had the same square.</p>}
      {turn.guess ? <p>{turn.guess.name} locked in {at(turn.guess.square)} after {seconds < 90 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`}. {turn.guess.right ? 'Right.' : 'Wrong.'}</p>
        : turn.end === 'filled' ? <p>Nobody there could guess it, so it was filled in.</p> : <p>Nobody guessed it.</p>}
      {turn.standing.length > 0 && <p>Votes: {turn.standing.map((v) => `${v.name} ${label(grid, v.square)}`).join(', ')}.</p>}
      {moved.length > 0 && <p>Before that: {moved.map((v) => `${v.name} ${label(grid, v.square!)}`).join(', ')}.</p>}
    </div>
  );
}

function Ending({ grid, turns, mine, again }: { grid: GridRecord; turns: Turn[]; mine: (Square | null)[]; again(): void }) {
  const tried = mine.filter((m) => m !== null).length, right = turns.filter((t, i) => mine[i] === t.square).length;
  return (
    <div class="over">
      <h2><b>{grid.right} of {grid.guessed}</b> right</h2>
      <p>That was {people(grid.players)}. {tried > 0 && `On your own you got ${right} of the ${tried} you tried.`}</p>
      <div class="line"><button onClick={again}>Go through it again</button></div>
    </div>
  );
}
