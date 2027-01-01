import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { MAX_NAME, MAX_WORD, SIZES, label, wordsOf, type Square, type View } from '../core/game.ts';
import type { ToServer } from '../core/protocol.ts';
import { Board, Tile } from './board.tsx';
import type { LinkStatus } from './link.ts';

interface Props {
  room: string;
  view: View;
  status: LinkStatus;
  refused: string | null;
  send(m: ToServer): void;
  rename(name: string): void;
  leave(): void;
}

export function Game({ room, view, status, refused, send, rename, leave }: Props) {
  const [chosen, setChosen] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const others = view.clues.filter((c) => !c.mine && !c.youKnew);
  const known = view.clues.filter((c) => c.youKnew);
  const clue = others.find((c) => c.id === chosen) ?? null;
  const mine = view.me.square ?? view.clues.find((c) => c.mine)?.square ?? null;

  const given = view.clues.find((c) => c.mine) ?? null;
  const result = useLatestResult(view);
  const [peek, setPeek] = useState<string | null>(null);
  useEffect(() => setPeek(null), [view]);

  const tapSquare = (square: Square, byKeyboard: boolean) => {
    const solved = view.solved.find((s) => s.square === square);
    if (solved) return setPeek(`${label(view, square)} is “${solved.word}”, from ${solved.name}.`);
    const c = clue ?? (others.length === 1 ? others[0]! : null);
    if (!c) return;
    setChosen(c.id);
    const same = c.picks.some((p) => p.you && p.square === square);
    send({ type: 'pick', clue: c.id, square: same ? null : square });
    if (byKeyboard && !same) setTimeout(() => document.querySelector<HTMLElement>('.guessingClue .primary')?.focus(), 150);
  };

  const notice = status === 'cut off' ? 'You are disconnected. Trying to reconnect…'
    : status === 'paused' ? 'The room was quiet, so the connection was closed. Tap anywhere to come back.'
    : refused ?? peek ?? result ?? (clue || view.over ? null : view.news.at(-1)?.text);
  return (
    <main class="game">
      <header>
        <h1>{room}</h1>
        <p>{view.solved.length} right{view.missed.length > 0 && `, ${view.missed.length} wrong`}{!view.over && `, ${view.left} left`}</p>
        <button onClick={() => setMenu(true)}>Menu</button>
      </header>
      <Grid view={view} mine={mine} clue={clue} given={given} tap={tapSquare} />
      <section class="panel">
        {notice && <p class={`news ${notice === result || notice === refused || notice === peek ? 'loud' : ''}`} role="status" key={notice}>{notice}</p>}
        {view.over ? <Over view={view} send={send} /> : <>
          {clue && <Guessing view={view} clue={clue} putBack={() => setChosen(null)} send={send} />}
          {!clue && others.length > 0 && (
            <div class="clues">
              <h2>{others.length === 1 ? 'A clue to guess' : 'Clues to guess'}</h2>
              <ul>{others.map((c) => <li key={c.id}><button onClick={() => { setChosen(c.id); scrollTo({ top: 0, behavior: 'smooth' }); }}><b>{c.word}</b><span><From view={view} clue={c} /></span></button></li>)}</ul>
            </div>
          )}
          {/* Above the clues to guess until yours is out, then below. Kept while
              guessing, so a half-typed clue is still there after. */}
          <div hidden={!!clue} class={given ? 'given' : 'first'}><MyCard view={view} send={send} /></div>
          {!clue && known.map((c) => <p class="known" key={c.id}>You had {label(view, c.square!)} too, but {c.name} gave a clue for it first: <b>{c.word}</b>. The others guess that one.</p>)}
        </>}
        <People room={room} view={view} />
      </section>
      {menu && <Menu room={room} view={view} send={send} rename={rename} leave={leave} close={() => setMenu(false)} />}
    </main>
  );
}

/** The bands mark your own square, or the one you picked for the clue you are
 *  guessing. */
function Grid({ view, mine, clue, given, tap }: { view: View; mine: Square | null; clue: View['clues'][number] | null; given: View['clues'][number] | null; tap(sq: Square, byKeyboard: boolean): void }) {
  const wrong = useLatestMiss(view);
  const [at, setAt] = useState(0); // the one square Tab stops at; arrows move from there
  const arrows = (e: KeyboardEvent, sq: Square) => {
    const n = view.size, to = { ArrowLeft: sq % n ? sq - 1 : sq, ArrowRight: (sq + 1) % n ? sq + 1 : sq, ArrowUp: sq - n, ArrowDown: sq + n }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (to >= 0 && to < n * n) (e.currentTarget as HTMLElement).parentElement!.querySelectorAll<HTMLElement>('.square')[to]!.focus();
  };
  const picked = clue?.picks.find((p) => p.you)?.square ?? null;
  return (
    <Board rows={view.rows} cols={view.cols} crossing={view.over ? null : clue ? picked : mine} class={clue ? 'guessing' : ''}>
      {Array.from({ length: view.size ** 2 }, (_, sq) => {
        const name = label(view, sq), [a, b] = wordsOf(view, sq);
        const solved = view.solved.find((s) => s.square === sq), missed = view.missed.find((m) => m.square === sq);
        const picks = (clue ?? given)?.picks.filter((p) => p.square === sq) ?? [];
        return (
          <button key={`${view.round}-${sq}`} class={`square ${sq === mine ? 'yours' : ''} ${sq === wrong ? 'wrong' : ''}`} data-square={name} tabIndex={sq === Math.min(at, view.size ** 2 - 1) ? 0 : -1} onFocus={() => setAt(sq)} onKeyDown={(e) => arrows(e, sq)} onClick={(e) => tap(sq, e.detail === 0)}
            aria-label={`${name}, ${a} and ${b}${solved ? `: ${solved.word}` : missed ? `: missed, ${missed.word}` : ''}${sq === mine ? ', your square' : ''}`}>
            {solved ? <Tile name={name} word={solved.word} /> : missed ? <Tile missed name={name} word={missed.word} />
              : picks.length > 0 && <Tags names={picks.sort((a, b) => +b.you - +a.you).map((p) => (p.you ? 'You' : p.name))} />}
          </button>
        );
      })}
    </Board>
  );
}

/** Who thinks a clue goes here. */
const Tags = ({ names }: { names: string[] }) =>
  <span class="picks">{(names.length > 2 ? [names[0]!, `+${names.length - 1}`] : names).map((n) => <i key={n}>{n}</i>)}</span>;

/** The latest result, for long enough to be read whatever else happens. */
function useLatestResult(view: View): string | null {
  const last = view.news.filter((n) => n.result).at(-1);
  const [done, setDone] = useState(last?.n ?? 0);
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => setDone(last.n), 7000);
    return () => clearTimeout(t);
  }, [last?.n]);
  return last && last.n > done && !view.over ? last.text : null;
}

/** The square of a wrong guess, for a moment after it happens. */
function useLatestMiss(view: View): Square | null {
  const [square, setSquare] = useState<Square | null>(null);
  const seen = useRef(view.missed.length);
  useEffect(() => {
    const more = view.missed.length > seen.current;
    seen.current = view.missed.length;
    if (!more) return;
    setSquare(view.missed.at(-1)!.guess);
    const t = setTimeout(() => setSquare(null), 1600);
    return () => clearTimeout(t);
  }, [view.missed.length]);
  return square;
}

function MyCard({ view, send }: { view: View; send: Props['send'] }) {
  const given = view.clues.find((c) => c.mine);
  const square = view.me.square ?? given?.square ?? null;
  const [word, setWord] = useState('');
  const [changing, setChanging] = useState(false);
  // Someone took the square this player was writing a clue for. Until they
  // have seen that, what they type must not become a clue for the next one.
  const [lost, setLost] = useState<Square | null>(null);
  const before = useRef({ square, round: view.round, sent: false });
  const input = useRef<HTMLInputElement>(null);
  const hasKeyboard = matchMedia('(hover: hover) and (pointer: fine)').matches;
  useLayoutEffect(() => {
    const was = before.current;
    const interrupted = was.square !== null && was.square !== square && was.round === view.round && !was.sent && !given && !!word.trim();
    before.current = { square, round: view.round, sent: false };
    if (interrupted) setLost(was.square);
    else if (hasKeyboard && view.me.square !== null) input.current?.focus({ preventScroll: true });
    setWord(''); setChanging(false);
  }, [square, view.round, given?.word]);

  if (lost !== null) {
    const by = view.clues.find((c) => c.youKnew && c.square === lost) ?? view.solved.find((s) => s.square === lost);
    return (
      <div class="mine interrupted">
        <p>{by ? <>{by.name} gave a clue for {label(view, lost)} before you did: <b>{by.word}</b>.</> : <>{label(view, lost)} was just taken.</>} You have a new square.</p>
        <button class="primary" onClick={() => { setLost(null); if (hasKeyboard) setTimeout(() => input.current?.focus()); }}>Show my new square</button>
      </div>
    );
  }
  if (square === null) return <p class="mine">Every square has had its clue. Help guess the last ones.</p>;
  const [a, b] = wordsOf(view, square);
  if (given && !changing) {
    const picks = given.picks.map((p) => `${p.name} picked ${label(view, p.square)}.`).join(' ');
    return <div class="mine"><p>Your clue for {label(view, square)} is <b>{given.word}</b>. {picks || 'Someone else has to guess it.'} <button class="quiet" onClick={() => { setWord(given.word); setChanging(true); }}>Change it</button></p></div>;
  }
  return (
    <form class="mine" onSubmit={(e) => { e.preventDefault(); if (!word.trim()) return; before.current.sent = true; send({ type: 'clue', square, word }); if (given?.word === word.trim()) setChanging(false); }}>
      <h2><small>Your square</small><span><b>{label(view, square)}</b> <mark class="across">{a}</mark> and <mark class="down">{b}</mark></span></h2>
      <div class="line">
        <input ref={input} value={word} onInput={(e) => { before.current.sent = false; setWord(e.currentTarget.value); }} maxLength={MAX_WORD} placeholder="One word" aria-label="Your clue" autocomplete="off" autocapitalize="off" enterkeyhint="send" />
        <button class="primary" disabled={!word.trim()}>{given ? 'Change clue' : 'Give clue'}</button>
      </div>
    </form>
  );
}

/** The clue you are working on sits right under the grid. */
function Guessing({ view, clue, putBack, send }: { view: View; clue: View['clues'][number]; putBack(): void; send: Props['send'] }) {
  const yours = clue.picks.find((p) => p.you);
  return (
    <div class="guessingClue">
      <p><b>{clue.word}</b> <span>{clue.was ? `${clue.name} changed this from “${clue.was}”` : `From ${clue.name}`}</span></p>
      {!yours && <p>Tap the square it belongs to. Each clue gets only one guess.</p>}
      <div class="line">
        {yours && <button class="primary" onClick={() => send({ type: 'guess', clue: clue.id, word: clue.word, square: yours.square })}>Guess {label(view, yours.square)}</button>}
        <button class="quiet" onClick={putBack}>Not now</button>
      </div>
    </div>
  );
}

const From = ({ view, clue }: { view: View; clue: View['clues'][number] }) =>
  <>From {clue.name}{clue.knew.length > 0 && `. ${clue.knew.join(' and ')} had the same square`}{clue.picks.filter((p) => !p.you).map((p) => `. ${p.name} says ${label(view, p.square)}`).join('')}</>;

const DOING = { thinking: 'is thinking', clue: 'gave a clue', waiting: 'is guessing', away: 'is away' };

function People({ room, view }: { room: string; view: View }) {
  const others = view.players.filter((p) => !p.you);
  if (!others.length) return <div class="people"><p>Nobody else is here. Send them the link, and they can play as soon as they arrive.</p><Invite room={room} /></div>;
  return (
    <ul class="people">
      {others.map((p) => <li key={p.id}><span><b>{p.name}</b> {view.over && p.doing !== 'away' ? 'is here' : DOING[p.doing]}</span></li>)}
    </ul>
  );
}

function Over({ view, send }: { view: View; send: Props['send'] }) {
  const total = view.size ** 2, right = view.solved.length;
  return (
    <div class="over">
      <h2><b>{right} of {total}</b> right</h2>
      <NewGrid view={view} send={send} />
      {view.missed.length > 0 && <ul class="misses">{view.missed.map((m) => {
        const [a, b] = wordsOf(view, m.square!);
        return <li key={m.square}><b>{m.word}</b> was <b>{label(view, m.square!)}</b>, <mark class="across">{a}</mark> and <mark class="down">{b}</mark>. The guess was <b>{label(view, m.guess)}</b>.</li>;
      })}</ul>}
    </div>
  );
}

function NewGrid({ view, send, done }: { view: View; send: Props['send']; done?(): void }) {
  const [asking, setAsking] = useState<number | null>(null);
  const deal = (size: number) => { send({ type: 'newGrid', round: view.round, size }); done?.(); };
  if (asking !== null) {
    return <div><p>This ends the current grid for everyone. {view.left} {view.left === 1 ? 'square is' : 'squares are'} still open.</p><div class="line"><button class="primary" onClick={() => deal(asking)}>Start a new grid</button><button onClick={() => setAsking(null)}>Keep playing</button></div></div>;
  }
  return <div class="line newGrid"><p>New grid</p>{[...SIZES].reverse().map((n) => <button key={n} class={view.over && n === view.size ? 'primary' : ''} aria-label={`New ${n} by ${n} grid`} onClick={() => (view.over ? deal(n) : setAsking(n))}>{n} by {n}</button>)}</div>;
}

function Invite({ room }: { room: string }) {
  const [said, setSaid] = useState('');
  const url = location.href;
  const share = async () => {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'Griddy Guessy', text: `Play Griddy Guessy with me in ${room}`, url }); return; }
      catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); setSaid('Link copied'); }
    catch { setSaid(url); }
  };
  return <button onClick={share}>{said || 'Invite people'}</button>;
}

function Menu({ room, view, send, rename, leave, close }: Pick<Props, 'room' | 'view' | 'send' | 'rename' | 'leave'> & { close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(view.me.name);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} onClose={close} onClick={(e) => { if (e.target === dialog.current) close(); }}>
      <div class="menu">
        <header><h2>{room}</h2><button class="quiet" onClick={close}>Close</button></header>
        <Invite room={room} />
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { rename(name.trim()); close(); } }}>
          <label>Your name<span class="line"><input value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={MAX_NAME} /><button disabled={!name.trim() || name.trim() === view.me.name}>Save</button></span></label>
        </form>
        {!view.over && <NewGrid view={view} send={send} done={close} />}
        <details>
          <summary>How to play</summary>
          <p>You hold one secret square of the grid. Give a one-word clue that fits both the row word and the column word. Don’t use the words themselves.</p>
          <p>Anyone else can guess your clue. Tap a clue, tap the square you think it belongs to, talk it over, and press Guess. There is one guess for each clue, and a wrong guess loses that square.</p>
          <p>Someone else may hold the same square as you. Whoever gives a clue first takes it. Anyone else who had it gets a new square, and sits that clue out because they know the answer.</p>
          <p>You get a new square as soon as your clue is guessed. There are no turns. People can come and go at any time, and the game ends when every square has had its guess.</p>
        </details>
        <button class="leave" onClick={leave}>Leave the room</button>
      </div>
    </dialog>
  );
}
