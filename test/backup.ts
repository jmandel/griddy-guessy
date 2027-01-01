// The backup, tried against a real S3 bucket (in Docker): is the game
// still there after losing the machine, and does trouble with the bucket ever
// reach the players? Needs docker, and Litestream (scripts/get-litestream.sh .data/bin).
import { $ } from 'bun';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { View } from '../core/game.ts';
import { VERSION, type Sent, type ToServer } from '../core/protocol.ts';

const name = `griddy-bucket-${process.pid}`, S3 = 9870 + (process.pid % 100), PORT = S3 + 200;
const root = mkdtempSync(join(tmpdir(), 'griddy-backup-'));
const bucket = {
  BUCKET_NAME: 'games', AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${S3}`, AWS_ACCESS_KEY_ID: 'tester', AWS_SECRET_ACCESS_KEY: 'tester-secret',
  LITESTREAM: process.env.LITESTREAM ?? new URL('../.data/bin/litestream', import.meta.url).pathname,
};
let checks = 0;
const check = (ok: unknown, what: string) => { checks++; if (!ok) throw new Error(`FAILED: ${what}`); console.log(`ok  ${what}`); };
async function until<T>(what: string, f: () => T | Promise<T>, ms = 30_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(20)) { const x = await f(); if (x) return x as NonNullable<T>; }
  throw new Error(`never happened: ${what}`);
}

/** The server as anyone would run it, in its own process group so that all of it can be killed or frozen. */
function machine(dir: string, env: Record<string, string>) {
  const p = Bun.spawn(['setsid', 'bun', 'server/main.ts'], { env: { PATH: process.env.PATH!, HOME: process.env.HOME!, PORT: String(PORT), DATA_DIR: dir, ORIGINS: 'http://test', ...env }, stdout: 'pipe', stderr: 'pipe' });
  const said = Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]).then((x) => x.join(''));
  const health = () => fetch(`http://127.0.0.1:${PORT}/healthz`).then((r) => r.json() as Promise<{ backup: string }>, () => null);
  return {
    p, said, health, up: () => until('the server answers', health),
    signal: (s: NodeJS.Signals) => { try { process.kill(-p.pid, s); } catch { /* gone */ } },
    /** Power cut: everything at once, with no goodbye. */
    async crash() { this.signal('SIGKILL'); await p.exited; },
    async stop() { p.kill('SIGTERM'); await p.exited; },
  };
}
class Player {
  view: View | null = null;
  ws = new WebSocket(`ws://127.0.0.1:${PORT}/play?room=den`, { headers: { origin: 'http://test' } } as any);
  constructor(readonly name: string) {
    this.ws.onopen = () => this.say({ type: 'hello', version: VERSION, token: `token-of-${name}-0123456789`, name });
    this.ws.onmessage = ({ data }) => { const m: Sent = JSON.parse(data); if (m.type === 'view') this.view = m.view; };
  }
  say(m: ToServer) { this.ws.send(JSON.stringify(m)); }
}
const sit = async () => { const a = new Player('Ana'), b = new Player('Ben'); await until('both are in', () => a.view && b.view && a.view.players.filter((p) => p.doing !== 'away').length === 2); return [a, b] as const; };
/** One clue, guessed right. How long the longest step took. */
async function turn([a, b]: readonly [Player, Player], word: string) {
  let slowest = 0;
  const step = async (what: string, act: () => void, done: () => unknown) => { const t = performance.now(); act(); await until(what, done); slowest = Math.max(slowest, performance.now() - t); };
  const square = a.view!.me.square!, n = a.view!.solved.length;
  await step('the clue', () => a.say({ type: 'clue', square, word }), () => b.view!.clue?.word === word || b.view!.solved.length > n);
  if (b.view!.clue) await step('the guess', () => b.say({ type: 'guess', clue: b.view!.clue!.id, square }), () => a.view!.solved.length > n && a.view!.me.square !== null);
  return slowest;
}
const words = (v: View) => v.solved.map((s) => s.word).join(' ');

await $`docker run -d --rm --name ${name} -p 127.0.0.1:${S3}:7070 --entrypoint sh versity/versitygw -c ${'mkdir -p /data/games && exec versitygw --access tester --secret tester-secret --health /health posix /data'}`.quiet();
const bucketUp = () => until('the bucket answers', () => fetch(`http://127.0.0.1:${S3}/health`).then((r) => r.ok, () => false));
let m: ReturnType<typeof machine> | undefined;
try {
  await bucketUp();
  m = machine(join(root, 'plain'), {}); await m.up();
  check((await m.health())!.backup === 'off' && !existsSync(join(root, 'plain/litestream.yml')), 'with no bucket set there is no backup, and the game runs just the same');
  await turn(await sit(), 'plain'); await m.stop();

  m = machine(join(root, 'one'), bucket); await m.up();
  let pair = await sit(); await turn(pair, 'alpha'); await turn(pair, 'bravo');
  const rows = pair[0].view!.rows; await Bun.sleep(3000);
  check((await m.health())!.backup === 'on', 'with a bucket set the backup is on');
  const [ana, ben] = pair, free = [0, 1, 2].filter((sq) => sq !== ben.view!.me.square);
  ana.say({ type: 'clue', square: ana.view!.me.square!, word: 'busy' }); await until('the clue', () => ben.view!.clue || ben.view!.solved.length > 2);
  // (If Ben had the same square it is filled in, and there is nothing to vote on.)
  for (let i = 0; i < 80; i++) { ben.say(ben.view!.clue ? { type: 'pick', clue: ben.view!.clue.id, square: free[i % 2]! } : { type: 'hello', version: VERSION, token: 'token-of-Ben-0123456789', name: `Ben${i % 2}` }); await Bun.sleep(500); if ((await m.health())!.backup !== 'on') throw new Error('FAILED: it called a busy room behind'); }
  if (ben.view!.clue) ben.say({ type: 'guess', clue: ben.view!.clue.id, square: ana.view!.clue!.square! });
  await until('it is guessed', () => ben.view!.solved.length === 3); await Bun.sleep(3000);
  check(true, 'and it is not called behind while people are playing without a pause');
  await m.crash(); rmSync(join(root, 'one'), { recursive: true });
  m = machine(join(root, 'two'), bucket); await m.up(); pair = await sit();
  check(words(pair[0].view!) === 'alpha bravo busy' && pair[0].view!.rows.join() === rows.join(), 'the machine is lost: a new one with an empty disk carries on with the same game');

  await turn(pair, 'charlie'); await m.stop(); // at once, as in an update
  m = machine(join(root, 'three'), bucket); await m.up(); pair = await sit();
  check(words(pair[0].view!) === 'alpha bravo busy charlie', 'a move made just before the server is stopped is in the backup');

  await turn(pair, 'delta'); m.signal('SIGSTOP'); await Bun.sleep(8000); m.signal('SIGCONT'); // as when a machine is put to sleep
  await turn(pair, 'echo'); await Bun.sleep(4000); await m.crash();
  m = machine(join(root, 'four'), bucket); await m.up(); pair = await sit();
  check(words(pair[0].view!) === 'alpha bravo busy charlie delta echo', 'a machine frozen straight after a move catches up when it wakes');

  await $`docker pause ${name}`.quiet();
  const slowest = Math.max(await turn(pair, 'foxtrot'), await turn(pair, 'golf'));
  check(slowest < 250, `the bucket is out of reach and play goes on at full speed (slowest step ${Math.round(slowest)} ms)`);
  await until('the server notices', async () => (await m!.health())!.backup === 'behind', 120_000);
  check(true, 'and /healthz says the backup is behind');
  await $`docker unpause ${name}`.quiet(); await bucketUp(); await turn(pair, 'hotel'); await Bun.sleep(15_000); await m.crash();
  m = machine(join(root, 'five'), bucket); await m.up(); pair = await sit();
  check(words(pair[0].view!) === 'alpha bravo busy charlie delta echo foxtrot golf hotel', 'when the bucket is back, what it missed is sent');

  pair[0].say({ type: 'newGrid', round: pair[0].view!.round, size: 5 }); await until('the next grid', () => pair[0].view!.round === 2); await m.stop();
  m = machine(join(root, 'six'), bucket); await m.up();
  const [past] = await fetch(`http://127.0.0.1:${PORT}/past?room=den`).then((r) => r.json()) as any[];
  check(past?.guessed === 9 && past.right === 9, 'past grids come back too'); await m.stop();

  await $`docker stop -t 0 ${name}`.quiet().nothrow();
  m = machine(join(root, 'seven'), bucket);
  const code = await Promise.race([m.p.exited, Bun.sleep(90_000).then(() => 'still running')]);
  check(typeof code === 'number' && code !== 0 && !existsSync(join(root, 'seven/griddy.sqlite')), 'an empty disk and no bucket: it refuses to start, rather than back up an empty game over the real one');
  console.log(`\nAll ${checks} checks passed.`);
} catch (e) { console.error(e); m?.signal('SIGKILL'); if (m) console.error((await m.said).slice(-3000)); process.exitCode = 1; }
finally { m?.signal('SIGKILL'); await $`docker rm -f ${name}`.quiet().nothrow(); rmSync(root, { recursive: true, force: true }); }
