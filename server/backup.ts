// An off-machine copy of the database, kept up to date within a second or so
// by Litestream (https://litestream.io), in any S3-compatible bucket.
//
// It is on when BUCKET_NAME is set and off when it isn't; nothing else
// changes. The rest are the usual S3 settings, so any provider will do:
//   BUCKET_NAME                                 turns it on
//   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
//   AWS_ENDPOINT_URL_S3                         not needed for Amazon's own S3
//   AWS_REGION                                  "us-east-1" unless given, which most accept
//   BACKUP_PATH                                 folder in the bucket, if shared
//   LITESTREAM                                  the program, if not on the PATH
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Env = Record<string, string | undefined>;
export interface Backup {
  /** 'behind': the bucket doesn't have the latest moves yet, a minute after
   *  they were made. It catches up by itself once it can. */
  status(): 'off' | 'on' | 'behind';
  /** A move has been saved here. */
  saved(): void;
  /** Send what is left, and stop. Close the database first. */
  stop(): Promise<void>;
}

const off: Backup = { status: () => 'off', saved() {}, stop: async () => {} };
const CHECK_AFTER = 30_000, ARRIVES_WITHIN = 10_000;
const KEEP = '720h'; // how far back a restore can go

export function litestreamConfig(env: Env, file: string): string {
  const endpoint = env.AWS_ENDPOINT_URL_S3 ?? env.AWS_ENDPOINT_URL;
  // (JSON strings are YAML strings. Keys are left to the environment.)
  return [
    'snapshot:', '  interval: 24h', `  retention: ${KEEP}`,
    'dbs:', `  - path: ${JSON.stringify(file)}`, '    replica:', '      type: s3',
    `      bucket: ${JSON.stringify(env.BUCKET_NAME)}`, `      path: ${JSON.stringify(env.BACKUP_PATH ?? 'griddy-guessy')}`, `      region: ${JSON.stringify(env.AWS_REGION ?? 'us-east-1')}`,
    ...(endpoint ? [`      endpoint: ${JSON.stringify(endpoint)}`, '      force-path-style: true'] : []), '',
  ].join('\n');
}

/** Call before opening the database: on a machine without one, this fetches
 *  it from the bucket. */
export async function startBackup(env: Env, dir: string, file: string): Promise<Backup> {
  if (!env.BUCKET_NAME) return off;
  const program = env.LITESTREAM ?? 'litestream', config = join(dir, 'litestream.yml');
  mkdirSync(dir, { recursive: true });
  writeFileSync(config, litestreamConfig(env, file));
  const run = (...args: string[]) => Bun.spawn([program, ...args], { env, stdout: 'pipe', stderr: 'pipe' });

  if (!existsSync(file)) {
    const restore = run('restore', '-config', config, '-if-replica-exists', file);
    const said = await new Response(restore.stderr).text() + await new Response(restore.stdout).text();
    // Starting empty would put an empty database over the one in the bucket.
    if (await restore.exited) throw new Error(`There is no database here, and it could not be fetched from the bucket:\n${said}`);
    console.log(existsSync(file) ? 'The database was restored from the bucket.' : 'The bucket has no database yet: starting a new one.');
  }

  let child: ReturnType<typeof run> | null = null, stopping = false, wait = 1000;
  const listen = async (stream: ReadableStream<Uint8Array>) => {
    for await (const chunk of stream.pipeThrough(new TextDecoderStream() as any) as any as AsyncIterable<string>) {
      for (const line of chunk.split('\n')) if (/level=(ERROR|WARN)/.test(line)) console.error(`backup: ${line}`);
    }
  };
  const keepRunning = async () => {
    while (!stopping) {
      const began = Date.now();
      try {
        child = run('replicate', '-config', config);
        void listen(child.stderr as any); void listen(child.stdout as any);
        await child.exited;
      } catch (e) { console.error('backup: could not start', e); }
      if (stopping) return;
      // Whatever is wrong with the backup, the game goes on without it.
      wait = Date.now() - began > 60_000 ? 1000 : Math.min(wait * 2, 60_000);
      console.error(`backup: stopped; trying again in ${wait / 1000} seconds`);
      await Bun.sleep(wait);
    }
  };
  void keepRunning();

  // Litestream can sit waiting on a bucket without a word, so ask the bucket
  // itself whether it has anything as new as our last move.
  let saves: number[] = [], checking: Timer | undefined, behind = false;
  const check = async () => {
    // Only moves that have had time to get there.
    const due = saves.findLast((t) => t <= Date.now() - ARRIVES_WITHIN), ask = run('ltx', '-config', config, '-level', 'all', file), giveUp = setTimeout(() => ask.kill('SIGKILL'), 15_000);
    const text = await new Response(ask.stdout).text();
    clearTimeout(giveUp);
    const newest = Math.max(0, ...(text.match(/\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)/g) ?? []).map(Date.parse));
    const was = behind;
    behind = due !== undefined && newest + 2000 < due; // (its times are in whole seconds)
    if (!behind && due) saves = saves.filter((t) => t > due);
    if (behind !== was) console.error(behind ? 'backup: the bucket does not have the latest moves' : 'backup: the bucket is up to date again');
    checking = saves.length ? setTimeout(check, CHECK_AFTER) : undefined;
  };
  return {
    status: () => (behind ? 'behind' : 'on'),
    saved() {
      saves.push(Date.now());
      if (saves.length > 1000) saves.splice(500, 1); // (a long outage needs no more than the first and last)
      checking ??= setTimeout(check, CHECK_AFTER);
    },
    async stop() {
      stopping = true;
      clearTimeout(checking);
      child?.kill('SIGTERM');
      await Promise.race([child?.exited, Bun.sleep(15_000)]);
    },
  };
}
