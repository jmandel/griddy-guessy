// Rooms in play: who is connected, when to tick, and sending everyone their
// own view after each change. All rules are in core/game.ts.
import { newRoom, nextChange, step, viewFor, type Event, type PlayerId, type State } from '../core/game.ts';
import type { ToPage, ToServer } from '../core/protocol.ts';
import type { Store } from './store.ts';

/** One open page. */
export interface Connection { send(message: ToPage): void }

class Room {
  state: State;
  /** A player may have the room open more than once. */
  connections = new Map<Connection, PlayerId>();
  timer?: Timer;

  constructor(readonly name: string, private store: Store, seed: () => number) {
    this.state = store.load(name) ?? newRoom(seed());
    // Nobody is connected to a room that was just loaded. Whoever was here
    // when the server stopped gets the usual time to come back.
    for (const [id, p] of Object.entries(this.state.players)) if (p.goneSince === null) this.apply({ type: 'disconnect', id });
    this.apply({ type: 'tick' });
  }

  /** Returns why the event was refused, if it was. */
  apply(event: Event): string | undefined {
    const now = Date.now();
    const { state, refused } = step(this.state, event, now);
    if (refused) return refused;
    this.state = state;
    // A full disk costs the save, never the game.
    try { this.store.save(this.name, state); } catch (e) { console.error(`room ${this.name}: not saved`, e); }
    for (const [c, id] of this.connections) {
      const view = viewFor(state, id, now);
      if (view) c.send({ type: 'view', view });
    }
    clearTimeout(this.timer);
    const next = nextChange(state, now);
    // (A moment late, so the change is certainly due.)
    if (next !== null && this.connections.size) this.timer = setTimeout(() => this.apply({ type: 'tick' }), Math.min(next - now + 5, 2 ** 30));
  }

  has(id: PlayerId) { return [...this.connections.values()].includes(id); }
}

export class Rooms {
  private rooms = new Map<string, Room>();
  constructor(private store: Store, private seed = () => crypto.getRandomValues(new Uint32Array(1))[0]!) {}

  receive(roomName: string, c: Connection, id: PlayerId | null, m: Exclude<ToServer, { type: 'ping' }>) {
    if (m.type === 'hello') return this.join(roomName, c, id!, m.name);
    const room = this.rooms.get(roomName);
    if (!room || !id || room.connections.get(c) !== id) return;
    if (m.type === 'leave') {
      for (const [other, pid] of room.connections) if (pid === id) room.connections.delete(other);
      room.apply({ type: 'leave', id });
      return this.letGo(room);
    }
    const why = room.apply({ ...m, id });
    if (why) c.send({ type: 'refused', why });
  }

  private join(name: string, c: Connection, id: PlayerId, playerName: string) {
    let room = this.rooms.get(name);
    if (!room) this.rooms.set(name, room = new Room(name, this.store, this.seed));
    room.connections.set(c, id);
    const why = room.apply({ type: 'join', id, name: playerName });
    if (why) {
      room.connections.delete(c);
      c.send({ type: 'refused', why });
      this.letGo(room);
    }
  }

  closed(roomName: string, c: Connection) {
    const room = this.rooms.get(roomName);
    const id = room?.connections.get(c);
    if (!room || !id) return;
    room.connections.delete(c);
    if (!room.has(id)) room.apply({ type: 'disconnect', id });
    this.letGo(room);
  }

  /** An empty room stays only on disk, and the clock catches up on return. */
  private letGo(room: Room) {
    if (room.connections.size) return;
    clearTimeout(room.timer);
    this.rooms.delete(room.name);
  }

  get count() { return this.rooms.size; }
}
