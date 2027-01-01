// How long each thing a player does takes, from the tap to the first frame
// that shows it, in a real browser.
//   bun run speed                                  the local build
//   URL=https://… DELAY=60 bun run speed           a deployed site, with 60 ms more each way
import { chromium, type Page } from 'playwright-core';
import { serve } from '../server/server.ts';

const server = process.env.URL ? null : serve({ port: 0, store: { load: () => null, save() {} }, origins: [], webDir: 'dist' });
const site = process.env.URL ?? `http://localhost:${server!.port}/`, delay = Number(process.env.DELAY ?? 0);
const room = `speed-${Date.now().toString(36)}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' });
const times = new Map<string, number[]>();
const note = (what: string, ms: number) => times.set(what, [...(times.get(what) ?? []), ms]);

async function visit(path = '') {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  if (delay) await page.routeWebSocket(/\/play/, (ws) => {
    const up = ws.connectToServer();
    ws.onMessage((m) => { setTimeout(() => up.send(m), delay); });
    up.onMessage((m) => { setTimeout(() => ws.send(m), delay); });
  });
  await page.goto(site + path);
  await page.waitForSelector('.welcome');
  note('first paint of the page', await page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0));
  return page;
}

/** Tap `target`; time until `shown` is true and painted. Both are page expressions. */
async function tap(page: Page, what: string, target: string, shown: string) {
  const ms = await page.evaluate(([target, shown]) => new Promise<number>((done) => {
    const $ = (q: string) => document.querySelector<HTMLElement>(q), button = (t: string) => [...document.querySelectorAll<HTMLElement>('button, a')].filter((b) => b.textContent === t).at(-1);
    const see = new Function('$', 'button', `return ${shown}`), el = new Function('$', 'button', `return ${target}`)($, button) as HTMLElement;
    const start = performance.now();
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    el.click();
    const look = () => { if (see($, button)) requestAnimationFrame(() => done(performance.now() - start)); else if (performance.now() - start > 15_000) done(NaN); else setTimeout(look, 1); };
    look();
  }), [target, shown] as const);
  note(what, ms);
}
const mine = async (p: Page) => (await p.locator('.yours').getAttribute('data-square'))!;
/** Time from now until something shows on another player's page. */
const watch = async (p: Page, what: string, shown: string) => { const start = Date.now(); await p.waitForFunction(shown, null, { polling: 1, timeout: 15_000 }); note(what, Date.now() - start); };

const ana = await visit(`#${room}`), ben = await visit(`#${room}`);
for (const [p, name] of [[ana, 'Ana'], [ben, 'Ben']] as const) {
  await p.getByLabel('Your name').pressSequentially(name, { delay: 100 });
  await tap(p, 'join a room', `button('Join ${room}')`, `$('.game')`);
}
for (let i = 0; i < 8; i++) {
  await Bun.sleep(1400);
  const square = await mine(ana), held = await mine(ben), word = `word${i}`;
  await ana.getByLabel('Your clue').fill(word);
  const arrives = watch(ben, 'see someone’s clue', `[...document.querySelectorAll('.clues b')].some((b) => b.textContent === '${word}')`);
  await tap(ana, 'give a clue', `button('Give clue')`, `document.body.textContent.includes('Your clue for')`);
  await arrives;
  await tap(ben, 'choose a clue', `$('.clues button.face')`, `$('.guessingClue')`);
  const other = (await ben.evaluate(([a, b]) => [...document.querySelectorAll<HTMLElement>('.square')].find((s) => !s.querySelector('.filled') && ![a, b].includes(s.dataset.square!))!.dataset.square!, [square, held] as const));
  for (const s of [other, square]) await tap(ben, 'vote for a square', `$('[data-square=${s}]')`, `$('[data-square=${s}] .votes')`);
  await Bun.sleep(400);
  const lands = watch(ana, 'see someone’s guess land', `document.querySelector('[data-square=${square}] .filled')`);
  await Promise.all([tap(ben, 'lock in a guess', `$('[data-square=${square}]')`, `$('[data-square=${square}] .filled')`), watch(ben, 'learn if your guess was right', `document.querySelector('.right')`), lands]);
}
for (let i = 0; i < 3; i++) {
  await Bun.sleep(1200);
  await tap(ana, 'open the menu', `button('Menu')`, `$('dialog')`);
  await tap(ana, 'press Next grid', `button('Next grid')`, `button('Start the next grid')`);
  const words = await ana.locator('.rows').textContent();
  await tap(ana, 'start the next grid', `button('Start the next grid')`, `$('.game .rows').textContent !== ${JSON.stringify(words)}`);
}
for (let i = 0; i < 3; i++) {
  await ana.getByRole('button', { name: 'Menu' }).click(); await ana.getByLabel('Your name').fill(`Ana${i}`);
  await tap(ana, 'change your name', `button('Save')`, `!$('dialog')`);
  await ana.getByRole('button', { name: 'Menu' }).click();
  await tap(ana, 'go to your rooms', `button('Go to your rooms')`, `$('.welcome')`);
  await Bun.sleep(500);
  await tap(ana, 'open a room from your list', `button('${room}')`, `$('.game')`);
}
await ana.getByRole('button', { name: 'Menu' }).click(); await ana.getByRole('button', { name: `Leave ${room} for good` }).click();
await Bun.sleep(7000); // the last result stays up this long before other news
const gone = watch(ben, 'see someone leave for good', `document.body.textContent.includes('left for good')`);
await tap(ana, 'leave for good, in the room', `button('Leave for good')`, `$('.welcome')`);
await gone;
await ben.getByRole('button', { name: 'Menu' }).click(); await ben.getByRole('link', { name: 'Go to your rooms' }).click(); await ben.getByRole('button', { name: `Leave ${room} for good` }).click();
await tap(ben, 'leave for good, from the list', `button('Leave for good')`, `!button('${room}')`);
await ben.getByLabel('Room name').fill(`${room}-new`); await Bun.sleep(700);
await tap(ben, 'create a room', `button('Create the room')`, `$('.game')`);

console.log(`${site}${delay ? `, with ${2 * delay} ms added to each round trip` : ''}\n`);
for (const [what, ms] of times) { const s = ms.toSorted((a, b) => a - b); console.log(`${what.padEnd(32)} ${String(Math.round(s[s.length >> 1]!)).padStart(5)} ms   slowest ${Math.round(s.at(-1)!)}`); }
await browser.close(); await server?.stop(); process.exit(0);
