// Rooms in play: who is connected, when to tick, and sending everyone their
// own view after each change. All rules are in core/game.ts.
import { namesake, newRoom, nextChange, step, viewFor, type Event, type PlayerId, type State } from '../core/game.ts';
import { CLOSED_LEFT, type ToPage, type ToServer } from '../core/protocol.ts';
import { realClock, type Clock } from './clock.ts';
import type { Notifier } from './notify.ts';
import type { Store } from './store.ts';

/** One open page. */
export interface Connection { send(message: ToPage): void; close(code: number): void }

class Room {
  state: State;
  /** A player may have the room open more than once. */
  connections = new Map<Connection, PlayerId>();
  /** The pages someone has in front of them. */
  looking = new Set<Connection>();
  /** When the last of them went. */
  lookedAt: number;
  private cancelTick = () => {};
  /** The last state saved: null for a room that is new. */
  private kept: State | null;

  constructor(readonly name: string, private store: Store, private clock: Clock, seed: () => number, private moved: (room: Room, before: State) => void, size?: number) {
    this.lookedAt = clock.now();
    this.kept = store.load(name);
    this.state = this.kept ?? newRoom(seed(), size);
    // Nobody is connected to a room that was just loaded. Whoever was here
    // when the server stopped gets the usual time to come back.
    for (const [id, p] of Object.entries(this.state.players)) if (p.goneSince === null) this.apply({ type: 'disconnect', id });
    this.apply({ type: 'tick' });
  }

  /** Returns why the event was refused, if it was. */
  apply(event: Event): string | undefined {
    const now = this.clock.now();
    const { state, refused } = step(this.state, event, now);
    if (refused) return refused;
    const before = this.kept, was = this.state;
    this.state = state;
    // A full disk costs the save, never the game.
    try { this.store.save(this.name, before, state, now); this.kept = state; } catch (e) { console.error(`room ${this.name}: not saved`, e); }
    for (const [c, id] of this.connections) {
      const view = viewFor(state, id, now);
      if (view) c.send({ type: 'view', view });
    }
    this.moved(this, was);
    this.sleep();
    const next = nextChange(state, now);
    // (A moment late, so the change is certainly due.)
    if (next !== null && this.connections.size) this.cancelTick = this.clock.after(next - now + 5, () => this.apply({ type: 'tick' }));
  }

  sleep() { this.cancelTick(); this.cancelTick = () => {}; }

  drop(c: Connection) { this.connections.delete(c); if (this.looking.delete(c)) this.lookedAt = this.clock.now(); }
  has(id: PlayerId) { return [...this.connections.values()].includes(id); }
  isLooking(id: PlayerId) { return [...this.looking].some((c) => this.connections.get(c) === id); }
}

export class Rooms {
  private rooms = new Map<string, Room>();
  /** When players last had a room in front of them, if that was lately. */
  private looked = new Map<string, number>();
  constructor(private store: Store, private clock = realClock, private seed = () => crypto.getRandomValues(new Uint32Array(1))[0]!, private notifier?: Notifier) {}

  /** A page is, or isn't, in front of someone. */
  look(roomName: string, c: Connection, on: boolean) {
    const room = this.rooms.get(roomName), id = room?.connections.get(c);
    if (!room || !id) return;
    if (on) { room.looking.add(c); this.notifier?.looking(roomName, id); }
    else if (room.looking.delete(c)) { room.lookedAt = this.clock.now(); if (!room.isLooking(id)) this.looked.set(`${roomName}\n${id}`, this.clock.now()); }
  }
  /** When anyone last had a room in front of them. */
  lastLooked(roomName: string) { const room = this.rooms.get(roomName); return !room ? null : room.looking.size ? this.clock.now() : room.lookedAt; }
  private moved = (room: Room, before: State) => this.notifier?.moved(room.name, before, room.state, (id) =>
    room.isLooking(id) ? 'now' : this.looked.get(`${room.name}\n${id}`) ?? room.state.players[id]?.goneSince ?? 0);

  /** Who a connection is for, once it has joined. */
  who(roomName: string, c: Connection): PlayerId | null { return this.rooms.get(roomName)?.connections.get(c) ?? null; }

  receive(roomName: string, c: Connection, device: string, m: Exclude<ToServer, { type: 'ping' | 'looking' | 'notify' }>) {
    if (m.type === 'hello') return this.join(roomName, c, device, m);
    if (m.type === 'leave') return this.leave(roomName, c, this.store.who(roomName, device));
    const room = this.rooms.get(roomName), id = this.who(roomName, c);
    if (!room || !id) return;
    const why = room.apply({ ...m, id });
    if (why) c.send({ type: 'refused', why });
  }

  private open(name: string, size?: number) {
    let room = this.rooms.get(name);
    if (!room) this.rooms.set(name, room = new Room(name, this.store, this.clock, this.seed, this.moved, size));
    return room;
  }

  private leave(name: string, c: Connection, id: PlayerId) {
    const room = this.open(name);
    const theirs = [...room.connections].filter(([, pid]) => pid === id).map(([other]) => other);
    for (const other of theirs) room.drop(other);
    room.apply({ type: 'leave', id });
    for (const other of new Set([c, ...theirs])) { other.send({ type: 'left' }); other.close(CLOSED_LEFT); }
    this.letGo(room);
  }

  private join(name: string, c: Connection, device: string, m: Extract<ToServer, { type: 'hello' }>) {
    const room = this.open(name, m.size);
    let id = this.store.who(name, device), playerName = m.name;
    const other = namesake(room.state, id, playerName);
    if (other && m.itsMe) id = this.become(room, device, id, other);
    else if (other) {
      // (Pages from before version 4 can't ask. Whoever is in the room stays as they are.)
      const me = room.state.players[id];
      if (m.version >= 4 || !me) { c.send(m.version >= 4 ? { type: 'taken', name: room.state.players[other]!.name } : { type: 'reload' }); return this.letGo(room); }
      playerName = me.name;
    }
    room.connections.set(c, id);
    this.look(name, c, true); // until the page says otherwise
    const why = room.apply({ type: 'join', id, name: playerName });
    if (why) {
      room.drop(c);
      c.send({ type: 'refused', why });
      this.letGo(room);
    }
  }

  /** This device's player turns out to be someone who is in the room already. */
  private become(room: Room, device: string, id: PlayerId, other: PlayerId): PlayerId {
    for (const [c, pid] of room.connections) if (pid === id) room.connections.set(c, other);
    if (room.state.players[id]) room.apply({ type: 'merge', id, into: other });
    this.store.isNow(room.name, device, other, id);
    return other;
  }

  closed(roomName: string, c: Connection) {
    const room = this.rooms.get(roomName);
    const id = room?.connections.get(c);
    if (!room || !id) return;
    this.look(roomName, c, false);
    room.drop(c);
    if (!room.has(id)) room.apply({ type: 'disconnect', id });
    this.letGo(room);
  }

  /** An empty room stays only on disk, and the clock catches up on return. */
  private letGo(room: Room) {
    if (room.connections.size) return;
    room.sleep();
    this.rooms.delete(room.name);
  }

  get count() { return this.rooms.size; }
}
