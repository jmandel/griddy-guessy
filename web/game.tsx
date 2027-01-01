import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { MAX_NAME, MAX_WORD, label, whyNotClue, wordsOf, type Square, type View } from '../core/game.ts';
import type { Subscribed, ToServer } from '../core/protocol.ts';
import { Board, Tile } from './board.tsx';
import { ClueOnTable } from './clue.tsx';
import { Install } from './install.tsx';
import { LeaveForGood } from './leave.tsx';
import { NotifySwitch } from './notify.tsx';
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
  tell(to: Subscribed | null, endpoint?: string): void;
  leaveForGood(): void;
}

export function Game({ room, view, sending, status, refused, send, rename, tell, leaveForGood }: Props) {
  const [menu, setMenu] = useState(false);
  const { clue } = view;
  const toGuess = clue && !clue.mine && !clue.youKnew ? clue : null;
  const result = useLatestResult(view);
  // Whoever comes back, perhaps from a notification, comes back to the game.
  useEffect(() => {
    const away = () => { if (document.visibilityState === 'hidden') setMenu(false); };
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, []);
  const [peek, setPeek] = useState<string | null>(null);
  useEffect(() => setPeek(null), [view]);

  const vote = (square: Square | null) => { if (toGuess) send({ type: 'pick', clue: toGuess.id, square }); };
  const lockIn = (square: Square) => {
    if (sending || !toGuess) return;
    navigator.vibrate?.(15);
    send({ type: 'guess', clue: toGuess.id, square });
  };

  // Tapping a square votes for it, and tapping it again takes the vote away.
  // (But not the second half of an accidental double tap.) Only the button
  // locks a guess in.
  const votedAt = useRef(0);
  const tapSquare = (square: Square) => {
    const solved = view.solved.find((s) => s.square === square);
    if (solved) return setPeek(`${label(view, square)} is “${solved.word}”, from ${solved.name}.`);
    if (!toGuess) return;
    if (!toGuess.picks.some((p) => p.you && p.square === square)) { votedAt.current = performance.now(); return vote(square); }
    if (performance.now() - votedAt.current > 250) vote(null);
  };

  const notice = status === 'cut off' ? 'You are disconnected. Trying to reconnect…'
    : status === 'paused' ? 'The room was quiet, so the connection was closed. Tap anywhere to come back.'
    : refused ?? peek ?? result ?? (clue || view.over ? null : view.news.at(-1)?.text);
  // On a laptop, a clue people can see without the tab in front of them.
  useEffect(() => { document.title = toGuess ? `“${toGuess.word}” – ${room}` : `${room} – Griddy Guessy`; }, [toGuess?.word, room]);
  return (
    <main class="game">
      <header>
        <h1>{room}</h1>
        <p>{view.solved.length} right{view.missed.length > 0 && `, ${view.missed.length} wrong`}{!view.over && `, ${view.left} left`}</p>
        <div class="line"><ShareLink room={room} /><button onClick={() => setMenu(true)}>Menu</button></div>
      </header>
      <Grid view={view} sending={sending} tap={tapSquare} />
      <section class="panel">
        {notice && <p class={`news ${notice === result || notice === refused || notice === peek ? 'loud' : ''}`} role="status" key={notice}>{notice}</p>}
        {view.over ? <Over room={room} view={view} send={send} /> : <>
          <ClueOnTable view={view} lockIn={lockIn} />
          <MyCard view={view} send={send} />
        </>}
        <People room={room} view={view} />
      </section>
      {menu && <Menu room={room} view={view} send={send} rename={rename} tell={tell} leaveForGood={leaveForGood} close={() => setMenu(false)} />}
    </main>
  );
}

/** The bands show the crossing in question. With a clue on the table that is
 *  the square you voted for, or the clue's own if you know it; otherwise it is
 *  the one you hold. When a guess is locked in they jump to it, on every screen. */
function Grid({ view, sending, tap }: { view: View; sending: Guessed | null; tap(sq: Square): void }) {
  const { clue } = view;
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
  const mine = view.me.square ?? (clue?.mine ? clue.square : null);
  const crossing = moment ? moment.square : sending ? sending.square : view.over ? null : clue ? clue.square ?? voted : mine;
  return (
    <Board rows={view.rows} cols={view.cols} crossing={crossing} turn={view.turn} class={moment || sending ? 'moment' : clue && !clue.mine && !clue.youKnew ? 'guessing' : ''}>
      {Array.from({ length: view.size ** 2 }, (_, sq) => {
        const name = label(view, sq), [a, b] = wordsOf(view, sq);
        const solved = view.solved.find((s) => s.square === sq), missed = view.missed.find((m) => m.square === sq);
        const votes = clue?.picks.filter((p) => p.square === sq) ?? [];
        const now = moment?.square === sq ? moment : null;
        return (
          <button key={`${view.round}-${sq}`} class={`square ${sq === mine ? 'yours' : ''} ${sq === voted ? 'armed' : ''} ${now ? (now.right ? 'right' : 'wrong') : ''} ${(sending || now) && placed.current === sq ? 'placed' : ''}`} data-square={name}
            tabIndex={sq === Math.min(at, view.size ** 2 - 1) ? 0 : -1} onFocus={() => setAt(sq)} onKeyDown={(e) => arrows(e, sq)} onClick={() => tap(sq)}
            aria-label={`${name}, ${a} and ${b}${solved ? `: ${solved.word}` : missed ? `: missed, ${missed.word}` : ''}${sq === mine ? ', your square' : ''}${sq === voted ? ', your vote, press again to take it away' : ''}`}>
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

/** Your square, and the clue you are writing for it. */
function MyCard({ view, send }: Pick<Props, 'view' | 'send'>) {
  const [problem, setProblem] = useState<string>();
  const given = view.clue?.mine ? view.clue : null;
  const square = view.me.square ?? given?.square ?? null;
  const [word, setWord] = useState('');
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
    setWord('');
  }, [square, view.round, given?.id]);

  // A clue arriving above pushes this down: keep what is being typed in sight
  // (a phone's keyboard may cover the rest).
  useLayoutEffect(() => { if (document.activeElement === input.current) input.current?.closest('.mine')?.scrollIntoView({ block: 'nearest' }); }, [view.clue?.id]);

  if (lost !== null) {
    const by = (view.clue?.youKnew && view.clue.square === lost ? view.clue : null) ?? view.solved.find((s) => s.square === lost);
    return (
      <div class="mine interrupted">
        <p>{by ? <>{by.name} gave a clue for {label(view, lost)} before you did: <b>{by.word}</b>.</> : <>{label(view, lost)} was just taken.</>} You have a new square.</p>
        <button class="primary" onClick={() => { setLost(null); if (hasKeyboard) setTimeout(() => input.current?.focus()); }}>Show my new square</button>
      </div>
    );
  }
  if (square === null) return <p class="mine">Every square has had its clue. Help guess the last one.</p>;
  const [a, b] = wordsOf(view, square), wait = !!view.clue;
  if (given) return null; // it is on the table, with the others
  return (
    <form class="mine" onSubmit={(e) => { e.preventDefault(); const why = wait ? `${view.clue!.name}’s clue has to be guessed first.` : whyNotClue(view, [...view.solved, ...view.missed], square, word); setProblem(why); if (why) return; before.current.sent = true; send({ type: 'clue', square, word }); }}>
      <h2><small>Your square</small><span><b>{label(view, square)}</b> <mark class="across">{a}</mark> and <mark class="down">{b}</mark></span></h2>
      <div class="line">
        <input ref={input} value={word} onInput={(e) => { before.current.sent = false; setProblem(undefined); setWord(e.currentTarget.value); }} maxLength={MAX_WORD} placeholder="One word" aria-label="Your clue" autocomplete="off" autocapitalize="off" enterkeyhint="send" />
        <button class="primary" disabled={!word.trim() || wait}>Give clue</button>
      </div>
      {wait ? <p class="hint">You can give yours once {view.clue!.name}’s is guessed.</p> : problem && <p role="alert">{problem}</p>}
    </form>
  );
}

/** Who is here. What they are doing only means something with a clue out. */
function People({ room, view }: { room: string; view: View }) {
  const { clue } = view;
  const here = view.players.filter((p) => !p.you && p.doing !== 'away'), away = view.players.filter((p) => p.doing === 'away').map((p) => p.name);
  const doing = (p: View['players'][number]) => (p.doing === 'clue' ? 'gave the clue' : clue!.knew.includes(p.name) ? 'had the same square' : clue!.picks.some((v) => v.name === p.name) ? 'has voted' : 'is thinking');
  return (
    <div class="people">
      {!here.length ? <><p>Nobody else is here. Send them the link, and they can play as soon as they arrive.</p><ShareLink room={room} /></>
        : clue ? <ul>{here.map((p) => <li key={p.id}><b>{p.name}</b> {doing(p)}</li>)}</ul>
        : <p>Here: <b>{here.map((p) => p.name).join(', ')}</b></p>}
      {away.length > 0 && <p>Away: {away.join(', ')}</p>}
    </div>
  );
}

function Over({ room, view, send }: { room: string; view: View; send: Props['send'] }) {
  const total = view.size ** 2, right = view.solved.length;
  return (
    <div class="over">
      <h2><b>{right} of {total}</b> right</h2>
      <NewGrid view={view} send={send} />
      <p><a class="strong" href={`#${room}/past/last`}>Go back over this grid, clue by clue</a></p>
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

function Menu({ room, view, send, rename, tell, leaveForGood, close }: Pick<Props, 'room' | 'view' | 'send' | 'rename' | 'tell' | 'leaveForGood'> & { close(): void }) {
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
        <NotifySwitch room={room} tell={tell} />
        <Install />
        {!view.over && <NewGrid view={view} send={send} done={close} />}
        <p><a class="strong" href={`#${room}/past`}>Past grids</a></p>
        <details>
          <summary>How to play</summary>
          <p>You hold one secret square of the grid. Give a one-word clue that fits both the row word and the column word. Don’t use the words themselves, or a clue that has already been used in this grid.</p>
          <p>There is one clue on the table at a time, and anyone else can guess it. You can write yours meanwhile. A clue can’t be changed or taken back once it is given. Tap a square to vote for it, and everyone sees your name there. Talk it over. Tap it again to take your vote away. When the table agrees, anyone who has voted can press the button to lock their square in for everyone. Each clue gets one guess, and a wrong one loses that square.</p>
          <p>Someone else may hold the same square as you. Whoever gives a clue first takes it. Anyone else who had it gets a new square, and sits that clue out because they know the answer.</p>
          <p>You get a new square as soon as your clue is guessed. There are no turns: anyone can give the next clue. People can come and go at any time, and the game ends when every square has had its guess.</p>
        </details>
        <div class="exits">
          <p><a href="#">Go to your rooms</a> You keep your place here, and the others see that you are away.</p>
          <div><LeaveForGood room={room} leave={leaveForGood} /></div>
        </div>
      </div>
    </dialog>
  );
}
