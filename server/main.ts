import { serve } from './server.ts';
import { sqliteStore } from './store.ts';

const env = process.env;
const DAY = 24 * 60 * 60_000;
const store = sqliteStore(env.DATA_DIR ?? '.data');
const tidy = () => store.forgetRooms(Date.now() - 30 * DAY);
tidy();
setInterval(tidy, DAY);

const server = serve({
  port: Number(env.PORT ?? 8080),
  store,
  origins: (env.ORIGINS ?? 'https://joshuamandel.com').split(',').map((o) => o.trim()),
  webDir: env.WEB_DIR,
});
console.log(`Griddy Guessy is at http://localhost:${server.port}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void server.stop().then(() => { store.close(); process.exit(0); }); });
