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

export function myRooms(): string[] { try { return JSON.parse(read('rooms') ?? '[]'); } catch { return []; } }
export const rememberRoom = (room: string) => write('rooms', JSON.stringify([room, ...myRooms().filter((r) => r !== room)].slice(0, 6)));

/** The server: this page's own in development, else the one the site was built for. */
declare const GAME_SERVER: string;
export const playUrl = (room: string) => {
  const own = ['localhost', '127.0.0.1'].includes(location.hostname) || !GAME_SERVER;
  const base = own ? location.origin.replace(/^http/, 'ws') : GAME_SERVER;
  return `${base}/play?room=${encodeURIComponent(room)}`;
};
