import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { MAX_NAME, MAX_WORD, label, whyNotClue, wordsOf, type Square, type View } from '../core/game.ts';
import type { ToServer } from '../core/protocol.ts';
import { Board, Tile } from './board.tsx';
import { LeaveForGood } from './leave.tsx';
import { RoomLink, ShareLink } from './share.tsx';
import { SizeMenu } from './size.tsx';
import type { Guessed, LinkStatus } from './link.ts';

interface Props {
  room: string;
  view: View;
  /** A guess just locked in here, until its result arrives. */
  sending: Guessed | null;
  status: LinkStatus;
  refused: string | null;
  send(m: ToServer): void;
  rename(name: string): void;
  leaveForGood(): Promise<void>;
}

export function Game({ room, view, sending, status, refused, send, rename, leaveForGood }: Props) {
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

  // The clue the grid is about: the one chosen, or the only one there is.
  const focus = clue ?? (others.length === 1 ? others[0]! : null);
  const lockIn = (c: View['clues'][number], square: Square) => {
    if (sending) return;
    navigator.vibrate?.(15);
    send({ type: 'guess', clue: c.id, word: c.word, square });
  };

  // The first tap on a square is a vote, which everyone sees. A second tap on
  // it locks the guess in for the whole table. (Not the second half of an
  // accidental double tap.)
  const voted = useRef<{ clue: number; square: Square; at: number } | null>(null);
  const tapSquare = (square: Square) => {
    const solved = view.solved.find((s) => s.square === square);
    if (solved) return setPeek(`${label(view, square)} is “${solved.word}”, from ${solved.name}.`);
    if (!focus) return others.length ? setPeek('Choose a clue first, then tap its square.') : undefined;
    setChosen(focus.id);
    const mine = focus.picks.some((p) => p.you && p.square === square), v = voted.current;
    if (mine || (v?.clue === focus.id && v.square === square)) {
      if (!v || v.clue !== focus.id || v.square !== square || performance.now() - v.at > 250) lockIn(focus, square);
      return;
    }
    voted.current = { clue: focus.id, square, at: performance.now() };
    send({ type: 'pick', clue: focus.id, square });
  };

  const notice = status === 'cut off' ? 'You are disconnected. Trying to reconnect…'
    : status === 'paused' ? 'The room was quiet, so the connection was closed. Tap anywhere to come back.'
    : refused ?? peek ?? result ?? (clue || view.over ? null : view.news.at(-1)?.text);
  return (
    <main class="game">
      <header>
        <h1>{room}</h1>
        <p>{view.solved.length} right{view.missed.length > 0 && `, ${view.missed.length} wrong`}{!view.over && `, ${view.left} left`}</p>
        <div class="line"><ShareLink room={room} /><button onClick={() => setMenu(true)}>Menu</button></div>
      </header>
      <Grid view={view} mine={mine} clue={focus && (clue || !given) ? focus : null} guessing={!!clue} given={given} sending={sending} tap={tapSquare} />
      <section class="panel">
        {notice && <p class={`news ${notice === result || notice === refused || notice === peek ? 'loud' : ''}`} role="status" key={notice}>{notice}</p>}
        {view.over ? <Over view={view} send={send} /> : <>
          {clue && <Guessing view={view} clue={clue} putBack={() => setChosen(null)} lockIn={lockIn} />}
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
      {menu && <Menu room={room} view={view} send={send} rename={rename} leaveForGood={leaveForGood} close={() => setMenu(false)} />}
    </main>
  );
}

/** The bands mark your own square, or the one you voted for while guessing.
 *  When a guess is locked in they jump to it, on every screen. */
function Grid({ view, mine, clue, guessing, given, sending, tap }: { view: View; mine: Square | null; clue: View['clues'][number] | null; guessing: boolean; given: View['clues'][number] | null; sending: Guessed | null; tap(sq: Square): void }) {
  const moment = useLockedIn(view);
  // Whoever locked it in has already seen their tile go down.
  const placed = useRef<Square | null>(null);
  if (sending) placed.current = sending.square;
  useEffect(() => {
    if (sending || moment) return;
    // (The result and its moment are two renders, so not at once.)
    const t = setTimeout(() => { placed.current = null; }, 50);
    return () => clearTimeout(t);
  }, [sending, moment]);
  const [at, setAt] = useState(0); // the one square Tab stops at; arrows move from there
  const arrows = (e: KeyboardEvent, sq: Square) => {
    const n = view.size, to = { ArrowLeft: sq % n ? sq - 1 : sq, ArrowRight: (sq + 1) % n ? sq + 1 : sq, ArrowUp: sq - n, ArrowDown: sq + n }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    if (to >= 0 && to < n * n) (e.currentTarget as HTMLElement).parentElement!.querySelectorAll<HTMLElement>('.square')[to]!.focus();
  };
  const voted = clue?.picks.find((p) => p.you)?.square ?? null;
  const crossing = moment ? moment.square : sending ? sending.square : view.over ? null : guessing ? voted : mine;
  return (
    <Board rows={view.rows} cols={view.cols} crossing={crossing} turn={view.turn} class={moment || sending ? 'moment' : guessing ? 'guessing' : ''}>
      {Array.from({ length: view.size ** 2 }, (_, sq) => {
        const name = label(view, sq), [a, b] = wordsOf(view, sq);
        const solved = view.solved.find((s) => s.square === sq), missed = view.missed.find((m) => m.square === sq);
        const votes = (clue ?? given)?.picks.filter((p) => p.square === sq) ?? [];
        const now = moment?.square === sq ? moment : null;
        return (
          <button key={`${view.round}-${sq}`} class={`square ${sq === mine ? 'yours' : ''} ${guessing && sq === voted ? 'armed' : ''} ${now ? (now.right ? 'right' : 'wrong') : ''} ${(sending || now) && placed.current === sq ? 'placed' : ''}`} data-square={name}
            tabIndex={sq === Math.min(at, view.size ** 2 - 1) ? 0 : -1} onFocus={() => setAt(sq)} onKeyDown={(e) => arrows(e, sq)} onClick={() => tap(sq)}
            aria-label={`${name}, ${a} and ${b}${solved ? `: ${solved.word}` : missed ? `: missed, ${missed.word}` : ''}${sq === mine ? ', your square' : ''}${sq === voted ? ', your vote, press again to lock it in' : ''}`}>
            {solved ? <Tile name={name} word={solved.word} /> : missed ? <Tile missed name={name} word={missed.word} />
              : sending?.square === sq ? <Tile name={name} word={sending.word} />
              : now ? <Tile lost name={name} word={now.word} />
              : votes.length > 0 && <Votes names={votes.sort((x, y) => +y.you - +x.you).map((p) => (p.you ? 'You' : p.name))} />}
          </button>
        );
      })}
    </Board>
  );
}

/** Who votes for this square. */
const Votes = ({ names }: { names: string[] }) =>
  <span class="votes">{(names.length > 3 ? [...names.slice(0, 2), `+${names.length - 2}`] : names).map((n) => <i key={n}>{n}</i>)}</span>;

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

/** A guess that has just been locked in, for as long as its moment lasts. */
function useLockedIn(view: View): { square: Square; right: boolean; word: string } | null {
  const [moment, setMoment] = useState<{ square: Square; right: boolean; word: string } | null>(null);
  const seen = useRef({ right: view.solved.length, wrong: view.missed.length, round: view.round });
  useLayoutEffect(() => {
    const was = seen.current;
    seen.current = { right: view.solved.length, wrong: view.missed.length, round: view.round };
    if (was.round !== view.round) return setMoment(null);
    const right = view.solved.length > was.right;
    if (!right && view.missed.length <= was.wrong) return;
    const last = right ? view.solved.at(-1)! : view.missed.at(-1)!;
    setMoment({ right, word: last.word, square: 'guess' in last ? last.guess as Square : last.square! });
  }, [view]);
  useEffect(() => {
    if (!moment) return;
    const t = setTimeout(() => setMoment(null), moment.right ? 850 : 1150);
    return () => clearTimeout(t);
  }, [moment]);
  return moment;
}

function MyCard({ view, send }: { view: View; send: Props['send'] }) {
  const [problem, setProblem] = useState<string>();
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
    const picks = given.picks.map((p) => `${p.name} votes ${label(view, p.square)}.`).join(' ');
    return <div class="mine"><p>Your clue for {label(view, square)} is <b>{given.word}</b>. {picks || 'Someone else has to guess it.'} <button class="quiet" onClick={() => { setWord(given.word); setChanging(true); }}>Change it</button></p></div>;
  }
  return (
    <form class="mine" onSubmit={(e) => { e.preventDefault(); const why = whyNotClue(view, square, word); setProblem(why); if (why) return; before.current.sent = true; send({ type: 'clue', square, word }); if (given?.word === word.trim()) setChanging(false); }}>
      <h2><small>Your square</small><span><b>{label(view, square)}</b> <mark class="across">{a}</mark> and <mark class="down">{b}</mark></span></h2>
      <div class="line">
        <input ref={input} value={word} onInput={(e) => { before.current.sent = false; setProblem(undefined); setWord(e.currentTarget.value); }} maxLength={MAX_WORD} placeholder="One word" aria-label="Your clue" autocomplete="off" autocapitalize="off" enterkeyhint="send" />
        <button class="primary" disabled={!word.trim()}>{given ? 'Change clue' : 'Give clue'}</button>
      </div>
      {problem && <p role="alert">{problem}</p>}
    </form>
  );
}

/** The clue you are working on sits right under the grid. */
function Guessing({ view, clue, putBack, lockIn }: { view: View; clue: View['clues'][number]; putBack(): void; lockIn(clue: View['clues'][number], square: Square): void }) {
  const yours = clue.picks.find((p) => p.you);
  return (
    <div class="guessingClue">
      <p><b>{clue.word}</b> <span>{clue.was ? `${clue.name} changed this from “${clue.was}”` : `From ${clue.name}`}</span></p>
      <p>{yours ? `Everyone sees your vote. Tap ${label(view, yours.square)} again to lock it in as the one guess.` : 'Tap a square to vote for it.'}</p>
      <div class="line">
        {yours && <button class="primary" onClick={() => lockIn(clue, yours.square)}>Lock in {label(view, yours.square)}</button>}
        <button class="quiet" onClick={putBack}>Not now</button>
      </div>
    </div>
  );
}

const From = ({ view, clue }: { view: View; clue: View['clues'][number] }) =>
  <>From {clue.name}{clue.knew.length > 0 && `. ${clue.knew.join(' and ')} had the same square`}{clue.picks.filter((p) => !p.you).map((p) => `. ${p.name} votes ${label(view, p.square)}`).join('')}</>;

const DOING = { thinking: 'is thinking', clue: 'gave a clue', waiting: 'is guessing', away: 'is away' };

function People({ room, view }: { room: string; view: View }) {
  const here = view.players.filter((p) => !p.you && p.doing !== 'away'), away = view.players.filter((p) => p.doing === 'away').map((p) => p.name);
  return (
    <div class="people">
      {here.length > 0 ? <ul>{here.map((p) => <li key={p.id}><b>{p.name}</b> {view.over ? 'is here' : DOING[p.doing]}</li>)}</ul>
        : <><p>Nobody else is here. Send them the link, and they can play as soon as they arrive.</p><ShareLink room={room} /></>}
      {away.length > 0 && <p>Away: {away.join(', ')}</p>}
    </div>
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

/** What the next grid does with the word cards. */
const NEXT = ['The word cards stay in place and are turned upside down.', 'The word cards stay in place and are flipped over.', 'The word cards stay in place and are turned upside down.', 'New word cards are dealt.'];

function NewGrid({ view, send, done }: { view: View; send: Props['send']; done?(): void }) {
  const [size, setSize] = useState(view.size);
  const [asking, setAsking] = useState(false);
  useEffect(() => { setSize(view.size); setAsking(false); }, [view.round]);
  const deal = () => { send({ type: 'newGrid', round: view.round, size }); done?.(); };
  return (
    <div class="next">
      <div class="pair">
        <SizeMenu size={size} choose={setSize} />
        {!asking && <button class={view.over ? 'primary' : ''} onClick={view.over ? deal : () => setAsking(true)}>Next grid</button>}
      </div>
      <p>{size === view.size ? NEXT[view.turn] : NEXT[3]}</p>
      {asking && <>
        <p class="ask">This ends the current grid for everyone. {view.left} {view.left === 1 ? 'square is' : 'squares are'} still open.</p>
        <div class="line"><button class="primary" onClick={deal}>Start the next grid</button><button onClick={() => setAsking(false)}>Keep playing</button></div>
      </>}
    </div>
  );
}

function Menu({ room, view, send, rename, leaveForGood, close }: Pick<Props, 'room' | 'view' | 'send' | 'rename' | 'leaveForGood'> & { close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(view.me.name);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} onClose={close} onClick={(e) => { if (e.target === dialog.current) close(); }}>
      <div class="menu">
        <header><h2>{room}</h2><button class="quiet" onClick={close}>Close</button></header>
        <RoomLink room={room} />
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) { rename(name.trim()); close(); } }}>
          <label>Your name<span class="line"><input value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={MAX_NAME} /><button disabled={!name.trim() || name.trim() === view.me.name}>Save</button></span></label>
        </form>
        {!view.over && <NewGrid view={view} send={send} done={close} />}
        <details>
          <summary>How to play</summary>
          <p>You hold one secret square of the grid. Give a one-word clue that fits both the row word and the column word. Don’t use the words themselves.</p>
          <p>Anyone else can guess your clue. Tap a square to vote for it, and everyone sees your name there. Talk it over. Then anyone can tap their square a second time to lock it in for the whole table. Each clue gets one guess, and a wrong one loses that square.</p>
          <p>Someone else may hold the same square as you. Whoever gives a clue first takes it. Anyone else who had it gets a new square, and sits that clue out because they know the answer.</p>
          <p>You get a new square as soon as your clue is guessed. There are no turns. People can come and go at any time, and the game ends when every square has had its guess.</p>
        </details>
        <div class="exits">
          <p><a href="#">Go to your rooms</a> You keep your place here, and the others see that you are away.</p>
          <div><LeaveForGood room={room} leave={leaveForGood} /></div>
        </div>
      </div>
    </dialog>
  );
}
