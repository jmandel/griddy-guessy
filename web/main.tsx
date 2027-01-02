import { render } from 'preact';
import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { roomName } from '../core/protocol.ts';
import { MAX_NAME, type View } from '../core/game.ts';
import { CARDS } from '../core/cards.ts';
import { forgetRoom, hasLeft, isCarried, myName, myRooms, playUrl, rememberName, rememberRoom, token, toldServer, untold } from './device.ts';
import { Board, Tile } from './board.tsx';
import { Game } from './game.tsx';
import { HowToInstall, InstallOffer } from './install.tsx';
import { LeaveForGood } from './leave.tsx';
import { Link, connectEarly, leaveForGood, type Guessed, type LinkStatus } from './link.ts';
import { InEveryRoom, IsItYou, Sheet } from './menu.tsx';
import { renewNotify } from './notify.tsx';
import { PastGrids, Review } from './past.tsx';
import { RoomLink } from './share.tsx';
import { SizeMenu } from './size.tsx';
import { keepUpToDate } from './update.ts';

/** #room, #room/past, #room/past/12, or #room/past/last. (Or #?…, see `carried`.) */
const place = () => {
  if (isCarried()) return { room: '', past: false, grid: null, adding: true };
  const [room = '', page, grid] = decodeURIComponent(location.hash.slice(1)).split('/'); return { room: roomName(room), past: page === 'past', grid: grid === 'last' ? 'last' as const : Number(grid) || null, adding: false };
};
const suggestRoom = () => { const words = CARDS.flatMap((c) => [...c.front, ...c.back]).filter((w) => w.length < 9 && !w.includes(' ')), w = () => words[Math.floor(Math.random() * words.length)]!; return `${w()}-${w()}`; };

function App() {
  const [{ room, past, grid, adding }, setPlace] = useState(place);
  const [name, setName] = useState(myName);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const go = () => setPlace(place());
    addEventListener('hashchange', go);
    return () => removeEventListener('hashchange', go);
  }, []);
  const [size, setSize] = useState<number>();
  const enter = (r: string, n: string, size?: number) => {
    setSize(size);
    rememberName(n); setName(n); rememberRoom(r);
    location.hash = r; setPlace(place());
    redraw(0); // the room may be one that was left, at the same address
  };
  const rename = (n: string) => { rememberName(n); setName(n); };
  if (adding) return <HowToInstall />;
  if (room && past) return typeof grid === 'number' ? <Review room={room} id={grid} /> : <PastGrids room={room} last={grid === 'last'} />;
  if (!room || !name || hasLeft(room)) return <Welcome key={room} room={room} name={name} rename={rename} enter={enter} />;
  return <Room key={room} room={room} name={name} size={size} rename={rename} />;
}

/** The home page, or the door of a room for someone with no name yet. */
function Welcome({ room, name, rename, enter }: { room: string; name: string; rename(name: string): void; enter(room: string, name: string, size?: number): void }) {
  const [menu, setMenu] = useState(false);
  const [draft, setDraft] = useState(name);
  const [newRoom, setNewRoom] = useState(suggestRoom);
  const [size, setSize] = useState(5);
  const [rooms, setRooms] = useState(myRooms), back = !room && rooms.length > 0;
  const named = !room && !!name; // it is in the menu, then
  const target = room || roomName(newRoom);
  useEffect(() => { const t = setTimeout(() => { if (target) connectEarly(playUrl(target)); }, room ? 0 : 300); return () => clearTimeout(t); }, [target]);
  return (
    <main class="welcome">
      <header><h1>Griddy Guessy</h1><button type="button" onClick={() => setMenu(true)}>Menu</button></header>
      {back && <><Rooms rooms={rooms} changed={() => setRooms(myRooms())} /><InstallOffer /><h2>Start another room</h2></>}
      {!back && <Example />}
      {!back && <p>Everyone holds a secret square. Give a one-word clue that fits both its row and its column, and the others work out which square you have. You win or lose together.</p>}
      {room && hasLeft(room) && <p>You left {room} for good. You can join it again and get a new square.</p>}
      <form onSubmit={(e) => { e.preventDefault(); const said = named ? name : draft.trim(); if (said && target) enter(target, said, room ? undefined : size); }}>
        {!named && <label>Your name<input value={draft} onInput={(e) => setDraft(e.currentTarget.value)} maxLength={MAX_NAME} autocomplete="nickname" required /></label>}
        {!room && <>
          <div class="pair">
            <label>Room name<input value={newRoom} onInput={(e) => setNewRoom(e.currentTarget.value)} maxLength={40} autocapitalize="off" spellcheck={false} required /></label>
            <SizeMenu size={size} choose={setSize} />
          </div>
          {target && <RoomLink room={target} />}
          <p class="note">Anyone with the link can drop in at any time. Every room has its own game.</p>
        </>}
        <button class="primary">{room ? `Join ${room}` : myRooms().includes(target) ? 'Go to the room' : 'Create the room'}</button>
      </form>
      {!room && !back && <InstallOffer />}
      {room && <a href="#">Start a different room</a>}
      {menu && <Sheet title="Griddy Guessy" close={() => setMenu(false)}><section><InEveryRoom name={named ? name : null} rename={(n) => { rename(n); setMenu(false); }} /></section></Sheet>}
    </main>
  );
}

/** Out at once. The server hears of it in the background, or next time. */
function leaveRoom(room: string) { forgetRoom(room); tellServer(); }
function tellServer() {
  for (const room of untold()) void leaveForGood(playUrl(room), token).then((told) => { if (told && hasLeft(room)) toldServer(room); });
}

function Rooms({ rooms, changed }: { rooms: string[]; changed(): void }) {
  return (
    <nav>
      <h2>Your rooms</h2>
      <p>You keep your place in each of these until you leave it for good.</p>
      <ul>{rooms.map((r) => <li key={r}><a href={`#${r}`} onPointerDown={() => connectEarly(playUrl(r))} onPointerEnter={() => connectEarly(playUrl(r))} onFocus={() => connectEarly(playUrl(r))}>{r}</a><LeaveForGood room={r} leave={() => { leaveRoom(r); changed(); }} /></li>)}</ul>
    </nav>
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

function Room({ room, name, size, rename }: { room: string; name: string; size?: number; rename(name: string): void }) {
  const [view, setView] = useState<View | null>(null);
  const [sending, setSending] = useState<Guessed | null>(null);
  const [status, setStatus] = useState<LinkStatus>('fine');
  const [refused, setRefused] = useState<{ why: string; n: number } | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const link = useRef<Link | null>(null);
  useEffect(() => {
    document.title = `${room} – Griddy Guessy`;
    rememberRoom(room);
    let n = 0;
    const l = link.current = new Link({
      url: playUrl(room), token, name, size,
      onView: (v, s) => { setView(v); if (v.me.name.toLowerCase() === l.name.trim().toLowerCase()) setTaken(null); setSending(s); setRefused(null); },
      onRefused: (why) => setRefused({ why, n: ++n }),
      onTaken: setTaken,
      onStatus: setStatus,
      onOutdated: () => {
        // At once, then every so often, as the new page may still be on its way.
        const last = Number(sessionStorage.getItem('griddy:reloaded')), wait = Date.now() - last > 60_000 ? 0 : 15_000;
        setRefused({ why: 'The game has just been updated. This page will reload by itself.', n: ++n });
        setTimeout(() => { sessionStorage.setItem('griddy:reloaded', String(Date.now())); location.reload(); }, wait);
      },
      onLeft: () => { forgetRoom(room); toldServer(room); location.replace('#'); },
    });
    void renewNotify(room, (to) => l.whenIn(() => l.tell({ type: 'notify', to })));
    return () => { l.close(); document.title = 'Griddy Guessy'; };
  }, [room]);
  const goBy = (n: string) => { rename(n); link.current!.rename(n); };
  const question = taken !== null && <IsItYou key={taken} room={room} name={taken} suggest={view?.me.name ?? ''} yes={() => { rename(taken); link.current!.itsMe(taken); }} no={(n) => { setTaken(null); goBy(n); }} />;
  if (!view && question) return <main class="arriving">{question}</main>;
  if (!view) return <main class="arriving"><p class={refused ? '' : 'patient'}>{refused?.why ?? (status === 'cut off' ? `Still trying to reach ${room}…` : `Opening ${room}…`)}</p>{(refused || status === 'cut off') && <a href="#">Back to the start page</a>}</main>;
  return <>{question && <Sheet title={room} close={() => { setTaken(null); goBy(view.me.name); }}>{question}</Sheet>}<Game room={room} view={view} sending={sending} status={status} refused={refused?.why ?? null} send={(m) => { setRefused(null); link.current!.send(m); }} rename={goBy} tell={(to, endpoint) => link.current!.tell({ type: 'notify', to, ...(endpoint ? { endpoint } : {}) })} leaveForGood={() => { leaveRoom(room); location.replace('#'); }} /></>;
}

render(<App />, document.getElementById('app')!);
tellServer();
addEventListener('online', tellServer);

// (An empty touch listener is what makes iPhones show pressed buttons at once.)
document.addEventListener('touchstart', () => {}, { passive: true });
keepUpToDate();
