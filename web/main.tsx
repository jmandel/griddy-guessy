import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { roomName } from '../core/protocol.ts';
import type { View } from '../core/game.ts';
import { CARDS } from '../core/cards.ts';
import { myName, myRooms, playUrl, rememberName, rememberRoom, token } from './device.ts';
import { Board, Tile } from './board.tsx';
import { Game } from './game.tsx';
import { Link, type LinkStatus } from './link.ts';
import { Share, roomUrl } from './share.tsx';

const roomInAddress = () => roomName(decodeURIComponent(location.hash.slice(1)));
const suggestRoom = () => { const words = CARDS.flatMap((c) => [...c.front, ...c.back]).filter((w) => w.length < 9 && !w.includes(' ')), w = () => words[Math.floor(Math.random() * words.length)]!; return `${w()}-${w()}`; };

function App() {
  const [room, setRoom] = useState(roomInAddress);
  const [name, setName] = useState(myName);
  useEffect(() => {
    const go = () => setRoom(roomInAddress());
    addEventListener('hashchange', go);
    return () => removeEventListener('hashchange', go);
  }, []);
  const enter = (r: string, n: string) => {
    rememberName(n); setName(n);
    location.hash = r; setRoom(r);
  };
  if (!room || !name) return <Welcome room={room} name={name} enter={enter} />;
  return <Room key={room} room={room} name={name} rename={(n) => { rememberName(n); setName(n); }} />;
}

/** The home page, or the door of a room for someone with no name yet. */
function Welcome({ room, name, enter }: { room: string; name: string; enter(room: string, name: string): void }) {
  const [draft, setDraft] = useState(name);
  const [newRoom, setNewRoom] = useState(suggestRoom);
  const target = room || roomName(newRoom);
  return (
    <main class="welcome">
      <h1>Griddy Guessy</h1>
      <Example />
      <p>Everyone holds a secret square. Give a one-word clue that fits both its row and its column, and the others work out which square you have. You win or lose together.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (draft.trim() && target) enter(target, draft.trim()); }}>
        <label>Your name<input value={draft} onInput={(e) => setDraft(e.currentTarget.value)} maxLength={20} autocomplete="nickname" required /></label>
        {!room && <>
          <label>Room name<input value={newRoom} onInput={(e) => setNewRoom(e.currentTarget.value)} maxLength={40} autocapitalize="off" spellcheck={false} required /></label>
          <div class="roomLink">
            <p>Anyone with this link can drop in at any time. Every room has its own game.</p>
            <p><output>{target ? roomUrl(target).replace(/^https?:\/\//, '') : 'Type a room name to see its link.'}</output></p>
            {target && <Share room={target}>Share the link</Share>}
          </div>
        </>}
        <button class="primary">{room ? `Join ${room}` : 'Open the room'}</button>
      </form>
      {!room && myRooms().length > 0 && <nav><h2>Rooms you have been in</h2><ul>{myRooms().map((r) => <li key={r}><a href={`#${r}`}>{r}</a></li>)}</ul></nav>}
      {room && <a href="#">Start a different room</a>}
    </main>
  );
}

/** One crossing, explained: the bands meet, and the clue prints there. */
function Example() {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => { const t = setTimeout(() => setAt(4), 250); return () => clearTimeout(t); }, []);
  return (
    <div role="img" aria-label="An example: the row “beach” and the column “shovel” cross at the clue “sandcastle”.">
      <Board rows={['jungle', 'beach', 'winter']} cols={['king', 'shovel', 'bird']} crossing={at} class="example">
        {Array.from({ length: 9 }, (_, sq) => <span key={sq} class="square">{sq === 4 && at === 4 && <Tile name="B2" word="sandcastle" />}</span>)}
      </Board>
    </div>
  );
}

function Room({ room, name, rename }: { room: string; name: string; rename(name: string): void }) {
  const [view, setView] = useState<View | null>(null);
  const [status, setStatus] = useState<LinkStatus>('fine');
  const [refused, setRefused] = useState<{ why: string; n: number } | null>(null);
  const link = useRef<Link | null>(null);
  useEffect(() => {
    document.title = `${room} – Griddy Guessy`;
    rememberRoom(room);
    let n = 0;
    const l = link.current = new Link({
      url: playUrl(room), token, name,
      onView: (v) => { setView(v); setRefused(null); },
      onRefused: (why) => setRefused({ why, n: ++n }),
      onStatus: setStatus,
    });
    return () => { l.close(); document.title = 'Griddy Guessy'; };
  }, [room]);
  if (!view) return <main class="arriving"><p>{refused?.why ?? (status === 'cut off' ? `Still trying to reach ${room}…` : `Opening ${room}…`)}</p>{(refused || status === 'cut off') && <a href="#">Back to the start page</a>}</main>;
  return <Game room={room} view={view} status={status} refused={refused?.why ?? null} send={(m) => { setRefused(null); link.current!.send(m); }} rename={(n) => { rename(n); link.current!.rename(n); }} leave={() => { link.current!.leave(); location.hash = ''; }} />;
}

render(<App />, document.getElementById('app')!);
