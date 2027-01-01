import { useEffect, useRef, useState } from 'preact/hooks';
import { MAX_NAME, MAX_WORD, SIZES, label, type Square, type View } from '../core/game.ts';
import type { ToServer } from '../core/protocol.ts';
import { Board, Fit } from './board.tsx';
import type { LinkStatus } from './link.ts';

interface Props {
  room: string;
  view: View;
  status: LinkStatus;
  refused: string | null;
  send(m: ToServer): void;
  rename(name: string): void;
}

export function Game({ room, view, status, refused, send, rename }: Props) {
  const [chosen, setChosen] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const others = view.clues.filter((c) => !c.mine && !c.youKnew);
  const known = view.clues.filter((c) => c.youKnew);
  const clue = others.find((c) => c.id === chosen) ?? null;
  const waiting = others.filter((c) => c !== clue);
  const mine = view.me.square ?? view.clues.find((c) => c.mine)?.square ?? null;

  const tapSquare = (square: Square) => {
    const c = clue ?? (others.length === 1 ? others[0]! : null);
    if (!c) return;
    setChosen(c.id);
    const same = c.picks.some((p) => p.you && p.square === square);
    send({ type: 'pick', clue: c.id, square: same ? null : square });
  };

  return (
    <main class="game">
      <header>
        <h1>{room}</h1>
        <p>{view.solved.length} right{view.missed.length > 0 && `, ${view.missed.length} wrong`}, {view.open} left</p>
        <button onClick={() => setMenu(true)}>Menu</button>
      </header>
      <Grid view={view} mine={mine} clue={clue} tap={tapSquare} />
      <section class="panel">
        <p class="news" role="status" key={status === 'fine' ? refused ?? view.news.at(-1)?.n : status}>{status === 'cut off' ? 'You are disconnected. Trying to reconnect…' : status === 'paused' ? 'The room was quiet, so the connection was closed. Tap anywhere to come back.' : refused ?? view.news.at(-1)?.text}</p>
        {clue && <Guessing view={view} clue={clue} putBack={() => setChosen(null)} send={send} />}
        {view.over ? <Over view={view} send={send} /> : <MyCard view={view} send={send} />}
        {waiting.length > 0 && (
          <div class="clues">
            <h2>{clue ? 'Other clues' : waiting.length === 1 ? 'A clue to guess' : 'Clues to guess'}</h2>
            <ul>{waiting.map((c) => <li key={c.id}><button onClick={() => { setChosen(c.id); scrollTo({ top: 0, behavior: 'smooth' }); }}><b>{c.word}</b><span><From view={view} clue={c} /></span></button></li>)}</ul>
          </div>
        )}
        {known.map((c) => <p key={c.id}>You had {label(view, c.square!)} too, but {c.name} gave a clue for it first: <b>{c.word}</b>. The others guess that one.</p>)}
        <People room={room} view={view} />
      </section>
      {menu && <Menu room={room} view={view} send={send} rename={rename} close={() => setMenu(false)} />}
    </main>
  );
}

const crossing = (view: View, sq: Square) => [view.rows[Math.floor(sq / view.size)]!, view.cols[sq % view.size]!] as const;
/** The bands mark your own square, or the one you picked for the clue you are
 *  guessing. */
function Grid({ view, mine, clue, tap }: { view: View; mine: Square | null; clue: View['clues'][number] | null; tap(sq: Square): void }) {
  const wrong = useLatestMiss(view);
  const picked = clue?.picks.find((p) => p.you)?.square ?? null;
  return (
    <Board rows={view.rows} cols={view.cols} crossing={view.over ? null : clue ? picked : mine} class={clue ? 'guessing' : ''}>
      {Array.from({ length: view.size ** 2 }, (_, sq) => {
        const name = label(view, sq), [a, b] = crossing(view, sq);
        const solved = view.solved.find((s) => s.square === sq), missed = view.missed.find((m) => m.square === sq);
        const picks = clue?.picks.filter((p) => p.square === sq) ?? [];
        return (
          <button key={`${view.round}-${sq}`} class={`square ${sq === mine ? 'yours' : ''} ${sq === wrong ? 'wrong' : ''}`} data-square={name} disabled={!!solved || view.over} onClick={() => tap(sq)}
            aria-label={`${name}, ${a} and ${b}${solved ? `: ${solved.word}` : missed ? `: missed, ${missed.word}` : ''}${sq === mine ? ', your square' : ''}`}>
            {solved ? <Fit class="filled" text={solved.word} /> : missed ? <Fit class="missed" text={missed.word} />
              : picks.length > 0 && <span class="picks">{picks.map((p) => <i key={p.name}>{p.you ? 'You' : p.name}</i>)}</span>}
          </button>
        );
      })}
    </Board>
  );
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
  useEffect(() => { setWord(''); setChanging(false); }, [square, given?.id]);
  if (square === null) return <p class="mine">Every square has had its clue. Help guess the last ones.</p>;
  const [a, b] = crossing(view, square);
  const words = <h2><small>Your square is {label(view, square)}</small><span><mark class="across">{a}</mark> and <mark class="down">{b}</mark></span></h2>;
  if (given && !changing) {
    return <div class="mine">{words}<p>Your clue is <b>{given.word}</b>. Someone else has to guess it.</p><button onClick={() => { setWord(given.word); setChanging(true); }}>Change clue</button></div>;
  }
  return (
    <form class="mine" onSubmit={(e) => { e.preventDefault(); if (word.trim()) send({ type: 'clue', square, word }); }}>
      {words}
      <div class="line">
        <input value={word} onInput={(e) => setWord(e.currentTarget.value)} maxLength={MAX_WORD} placeholder="One word for both" aria-label="Your clue" autocomplete="off" autocapitalize="off" enterkeyhint="send" />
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
      <h2><small>Which square is this clue for?</small><span>{clue.word}</span></h2>
      <p><From view={view} clue={clue} /></p>
      {yours ? <p>You picked <mark class="across">{crossing(view, yours.square)[0]}</mark> and <mark class="down">{crossing(view, yours.square)[1]}</mark>.</p> : <p>Tap the square you think it belongs to.</p>}
      <div class="line">
        {yours && <button class="primary" onClick={() => send({ type: 'guess', clue: clue.id, square: yours.square })}>Guess {label(view, yours.square)}</button>}
        <button onClick={putBack}>Not now</button>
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
      <h2>You got <b>{right === total ? `all ${total}` : `${right} of ${total}`}</b> right</h2>
      {view.missed.length > 0 && <p>The clues you missed are crossed out in the squares where they belonged.</p>}
      <NewGrid view={view} send={send} />
    </div>
  );
}

function NewGrid({ view, send, done }: { view: View; send: Props['send']; done?(): void }) {
  const deal = (size: number) => { send({ type: 'newGrid', round: view.round, size }); done?.(); };
  return <div class="line">{[...SIZES].reverse().map((n) => <button key={n} class={view.over && n === view.size ? 'primary' : ''} onClick={() => deal(n)}>New {n} by {n} grid</button>)}</div>;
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

function Menu({ room, view, send, rename, close }: { room: string; view: View; send: Props['send']; rename: Props['rename']; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(view.me.name);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} onClose={close} onClick={(e) => { if (e.target === dialog.current) close(); }}>
      <div class="menu">
        <Invite room={room} />
        <form class="line" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { rename(name.trim()); close(); } }}>
          <input value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={MAX_NAME} aria-label="Your name" />
          <button disabled={!name.trim() || name.trim() === view.me.name}>Change name</button>
        </form>
        {!view.over && <div><p>A new grid ends this one for everyone.</p><NewGrid view={view} send={send} done={close} /></div>}
        <details>
          <summary>How to play</summary>
          <p>You hold one secret square of the grid. Give a one-word clue that fits both the row word and the column word. Don’t use the words themselves.</p>
          <p>Anyone else can guess your clue. Tap a clue, tap the square you think it belongs to, talk it over, and press Guess. There is one guess for each clue, and a wrong guess loses that square.</p>
          <p>Someone else may hold the same square as you. Whoever gives a clue first takes it. Anyone else who had it gets a new square, and sits that clue out because they know the answer.</p>
          <p>You get a new square as soon as your clue is guessed. There are no turns. People can come and go at any time, and the game ends when every square has had its guess.</p>
        </details>
        <a class="button" href="#">Leave the room</a>
        <button onClick={close}>Close</button>
      </div>
    </dialog>
  );
}
