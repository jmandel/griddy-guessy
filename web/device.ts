// What this device remembers: who you are, and the rooms you have been in.
const read = (k: string) => { try { return localStorage.getItem(`griddy:${k}`); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(`griddy:${k}`, v); } catch { /* private browsing */ } };

function makeToken() {
  const t = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  write('token', t);
  return t;
}
export const token = read('token') ?? makeToken();

export const myName = () => read('name') ?? '';
export const rememberName = (name: string) => write('name', name);

const list = (k: string): string[] => { try { return JSON.parse(read(k) ?? '[]'); } catch { return []; } };
const save = (k: string, rooms: string[]) => write(k, JSON.stringify(rooms.slice(0, 40)));

/** Rooms this device has a place in, latest first. */
export const myRooms = () => list('rooms');
/** Rooms left for good: only pressing Join goes back to one, never a link,
 *  the Back button or a reload by itself. */
export const hasLeft = (room: string) => list('left').includes(room);

export function rememberRoom(room: string) {
  save('rooms', [room, ...myRooms().filter((r) => r !== room)]);
  save('left', list('left').filter((r) => r !== room));
  toldServer(room);
}
export function forgetRoom(room: string) {
  rememberNotify(room, false);
  save('rooms', myRooms().filter((r) => r !== room));
  save('left', [room, ...list('left').filter((r) => r !== room)]);
  save('untold', [room, ...untold().filter((r) => r !== room)]);
}
/** Rooms left for good that the server hasn't heard about yet. */
export const untold = () => list('untold');
export const toldServer = (room: string) => save('untold', untold().filter((r) => r !== room));

/** Rooms this device wants notifications about. */
export const notifyRooms = () => list('notify');
export const wantsNotify = (room: string) => notifyRooms().includes(room);
export const rememberNotify = (room: string, on: boolean) => save('notify', [...(on ? [room] : []), ...notifyRooms().filter((r) => r !== room)]);

/** The server: this page's own in development, else the one the site was built for. */
declare const GAME_SERVER: string;
const server = () => (['localhost', '127.0.0.1'].includes(location.hostname) || !GAME_SERVER ? location.origin.replace(/^http/, 'ws') : GAME_SERVER);
export const playUrl = (room: string) => `${server()}/play?room=${encodeURIComponent(room)}`;
export const notifyKeyUrl = () => `${server().replace(/^ws/, 'http')}/notify`;
export const pastUrl = (room: string, grid?: number) => `${server().replace(/^ws/, 'http')}/past?room=${encodeURIComponent(room)}${grid ? `&grid=${grid}` : ''}`;
