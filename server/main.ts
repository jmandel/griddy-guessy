import { startBackup } from './backup.ts';
import { webPush } from './notify.ts';
import { serve } from './server.ts';
import { databaseFile, sqliteStore } from './store.ts';

const env = process.env;
const DAY = 24 * 60 * 60_000;
const dir = env.DATA_DIR ?? '.data';
const backup = await startBackup(env, dir, databaseFile(dir));
const store = sqliteStore(dir);
const tidy = () => store.forgetRooms(Date.now() - 30 * DAY);
tidy();
setInterval(tidy, DAY);

const origins = (env.ORIGINS ?? 'https://joshuamandel.com').split(',').map((o) => o.trim());
// Browsers' push services want a way to reach whoever runs this.
const contact = env.NOTIFY_CONTACT ?? origins.find((o) => o.startsWith('https:')) ?? 'mailto:nobody@example.org';

const server = serve({
  port: Number(env.PORT ?? 8080),
  store: { ...store, save(...move) { store.save(...move); backup.saved(); } },
  origins,
  webDir: env.WEB_DIR,
  backup: backup.status,
  ...(env.NOTIFY === 'off' ? {} : { notify: { ...webPush(store, contact), subs: store } }),
});
console.log(`Griddy Guessy is at http://localhost:${server.port} (backup ${backup.status()})`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void server.stop().then(() => { store.close(); return backup.stop(); }).then(() => process.exit(0)); });
