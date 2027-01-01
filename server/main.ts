import { serve } from './server.ts';
import { fileStore } from './store.ts';

const env = process.env;
const DAY = 24 * 60 * 60_000;
const store = fileStore(env.DATA_DIR ?? '.data');
const prune = () => store.prune(30 * DAY);
prune();
setInterval(prune, DAY);

const server = serve({
  port: Number(env.PORT ?? 8080),
  store,
  origins: (env.ORIGINS ?? 'https://joshuamandel.com').split(',').map((o) => o.trim()),
  webDir: env.WEB_DIR,
});
console.log(`Griddy Guessy is at http://localhost:${server.port}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void server.stop().then(() => process.exit(0)); });
