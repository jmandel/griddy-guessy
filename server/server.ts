// The HTTP and WebSocket front: who may connect, how much they may send.
import { createHash } from 'node:crypto';
import { join, normalize } from 'node:path';
import type { ServerWebSocket } from 'bun';
import { CLOSED_IDLE, OLDEST, parseToServer, roomName, type Sent, type ToPage } from '../core/protocol.ts';
import { realClock, type Clock } from './clock.ts';
import { Notifier, asSubscription, type Send, type Subscriptions } from './notify.ts';
import { Rooms, type Connection } from './rooms.ts';
import type { Store } from './store.ts';

export interface Config {
  port: number;
  store: Store;
  /** Pages allowed to connect, e.g. https://example.org. */
  origins: string[];
  /** Also serve the built page from here (development, or one machine for all). */
  webDir?: string;
  maxConnections?: number;
  maxPerAddress?: number;
  /** Close a connection nobody has played on for this long, so the machine can stop. */
  idleMs?: number;
  /** And after this long with the room on nobody's screen. */
  unseenMs?: number;
  /** Where a new room's luck comes from (tests choose). */
  seed?: () => number;
  clock?: Clock;
  /** How the off-machine copy is doing, for /healthz. */
  backup?: () => string;
  /** Notifications, if this server sends them. */
  notify?: { key: string; send: Send; subs: Subscriptions };
}

interface Data { room: string; address: string; device: string | null; connection: Connection; allowance: number; allowanceAt: number; playedAt: number; moves: number }

const PER_SECOND = 10, BURST = 40;

/** The public name of a device's secret token: also its player's id, unless
 *  they said they are someone already in the room. */
const idOf = (room: string, token: string) => createHash('sha256').update(`${room}\n${token}`).digest('hex').slice(0, 16);

export function serve({ port, store, origins, webDir, maxConnections = 500, maxPerAddress = 40, idleMs = 30 * 60_000, unseenMs = 5 * 60_000, clock = realClock, seed, backup = () => 'off', notify }: Config) {
  const notifier = notify && new Notifier(notify.subs, notify.send, clock);
  const rooms = new Rooms(store, clock, seed, notifier);
  const open = new Set<ServerWebSocket<Data>>();
  const perAddress = new Map<string, number>();

  const mayConnect = (req: Request, url: URL) => {
    const origin = req.headers.get('origin');
    if (!origin) return false;
    if (origins.includes(origin)) return true;
    return !!webDir && new URL(origin).host === (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host);
  };

  const server = Bun.serve<Data>({
    port,
    async fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname === '/healthz') return Response.json({ ok: true, connections: open.size, rooms: rooms.count, backup: backup() });
      if (url.pathname === '/play') {
        if (!mayConnect(req, url)) return new Response('This page may not connect here.', { status: 403 });
        const room = roomName(url.searchParams.get('room') ?? '');
        if (!room) return new Response('Which room?', { status: 400 });
        const address = req.headers.get('fly-client-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]!.trim() ?? server.requestIP(req)?.address ?? '';
        if (open.size >= maxConnections || (perAddress.get(address) ?? 0) >= maxPerAddress) return new Response('Too many connections.', { status: 503 });
        const now = clock.now();
        const data = { room, address, device: null, connection: null!, allowance: BURST, allowanceAt: now, playedAt: now, moves: 0 };
        return server.upgrade(req, { data }) ? undefined : new Response('This address is for WebSockets.', { status: 426 });
      }
      const origin = req.headers.get('origin'), headers = origin && mayConnect(req, url) ? { 'access-control-allow-origin': origin, vary: 'origin' } : undefined;
      if (url.pathname === '/notify') return notify ? new Response(notify.key, { headers }) : new Response('This server sends no notifications.', { status: 404, headers });
      if (url.pathname === '/past') {
        // Anyone who can name a room can join it, so they can look back at it.
        const room = roomName(url.searchParams.get('room') ?? ''), grid = Number(url.searchParams.get('grid'));
        const found = grid ? store.record(room, grid) : store.past(room);
        return found ? Response.json(found, { headers }) : new Response('No such grid.', { status: 404, headers });
      }
      if (webDir) {
        const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
        const file = Bun.file(join(webDir, path.endsWith('/') ? `${path}index.html` : path));
        if (await file.exists()) return new Response(file, { headers: { 'cache-control': 'no-cache' } });
      }
      return new Response('Not found', { status: 404 });
    },
    websocket: {
      // Bun pings, and closes a connection silent for this long (in seconds, and
      // it can take twice that): a phone that vanished without saying goodbye.
      idleTimeout: 10,
      sendPings: true,
      maxPayloadLength: 2048,
      open(ws) {
        ws.data.connection = { send: (m: ToPage) => { ws.send(JSON.stringify({ ...m, done: ws.data.moves } satisfies Sent)); }, close: (code) => ws.close(code) };
        open.add(ws);
        perAddress.set(ws.data.address, (perAddress.get(ws.data.address) ?? 0) + 1);
      },
      message(ws, raw) {
        const d = ws.data, now = clock.now();
        d.allowance = Math.min(BURST, d.allowance + (now - d.allowanceAt) / 1000 * PER_SECOND);
        d.allowanceAt = now;
        if (--d.allowance < 0) return ws.close(1008, 'Too many messages.');
        const m = parseToServer(String(raw));
        if (!m) return;
        if (m.type === 'ping') return d.connection.send({ type: 'pong' });
        if (m.type === 'looking') return rooms.look(d.room, d.connection, m.on);
        if (m.type === 'notify') {
          const id = rooms.who(d.room, d.connection);
          if (!notify || !id) return;
          const to = asSubscription(m.to);
          if (to) notify.subs.subscribe(d.room, id, to);
          else if (m.endpoint) notify.subs.unsubscribe(d.room, id, m.endpoint);
          return;
        }
        if (m.type === 'hello' && m.version < OLDEST) return d.connection.send({ type: 'reload' });
        d.playedAt = now;
        if (m.type === 'hello' || m.type === 'leave') {
          const device = idOf(d.room, m.token);
          if (d.device && d.device !== device) return ws.close(1008, 'One player per connection.');
          d.device = device;
        } else d.moves++;
        if (m.type === 'leave') notify?.subs.unsubscribe(d.room, store.who(d.room, d.device!));
        if (d.device) rooms.receive(d.room, d.connection, d.device, m);
      },
      close(ws) {
        open.delete(ws);
        const left = (perAddress.get(ws.data.address) ?? 1) - 1;
        if (left) perAddress.set(ws.data.address, left); else perAddress.delete(ws.data.address);
        rooms.closed(ws.data.room, ws.data.connection);
        if (!open.size) notifier?.hurry();
      },
    },
  });

  // While anyone is connected the machine can't sleep, so a room is let go
  // when nobody has played for a while, or much sooner when nobody has it on a
  // screen: pages left in background tabs. Each comes back when it is looked
  // at. A whole room goes together: someone waiting while others play is not idle.
  let cancelSweep = () => {};
  const sweep = () => {
    const lastPlay = new Map<string, number>();
    for (const { data } of open) lastPlay.set(data.room, Math.max(lastPlay.get(data.room) ?? 0, data.playedAt));
    const now = clock.now();
    for (const ws of open) {
      const { room, connection, playedAt } = ws.data;
      // (One with no player yet was opened early, by a start page.)
      const seen = rooms.who(room, connection) ? rooms.lastLooked(room) ?? playedAt : playedAt;
      if (now - lastPlay.get(room)! >= idleMs || now - seen >= unseenMs) ws.close(CLOSED_IDLE, 'idle');
    }
    cancelSweep = clock.after(Math.min(idleMs, 60_000), sweep);
  };
  sweep();

  return {
    port: server.port!,
    stop: async () => { cancelSweep(); await server.stop(true); },
  };
}
