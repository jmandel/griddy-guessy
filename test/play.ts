// A whole game in real browsers, through the page only: Ana on a phone, Ben on
// a laptop, Cy on a small phone with large text. Screenshots go to test/shots.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { newRoom, step } from '../core/game.ts';
import { TestClock } from '../server/clock.ts';
import { serve } from '../server/server.ts';
import { sqliteStore } from '../server/store.ts';

const shots = new URL('./shots/', import.meta.url).pathname;
rmSync(shots, { recursive: true, force: true }); mkdirSync(shots, { recursive: true });
/** A seed for which Ana and Ben get the same square. They join first and last:
 *  the second person in a room never gets the first one's square. */
function seed() {
  for (let n = 1; ; n++) {
    let s = newRoom(n);
    for (const id of ['a', 'b', 'c']) s = step(s, { type: 'join', id, name: id }, 0).state;
    if (s.players.a!.square === s.players.c!.square) return n;
  }
}
const dir = mkdtempSync(join(tmpdir(), 'griddy-'));
const clock = new TestClock();
const server = process.env.URL ? null : serve({ port: 0, clock, store: sqliteStore(dir), origins: [], webDir: 'dist', seed });
const site = process.env.URL ?? `http://localhost:${server!.port}/`;
const room = `test-${Date.now().toString(36)}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' });
const errors: string[] = [];
let checks = 0;
const check = (ok: unknown, what: string) => { checks++; if (!ok) throw new Error(`FAILED: ${what}`); console.log(`ok  ${what}`); };

async function open(name: string, viewport: { width: number; height: number }, more: { rem?: number; dark?: boolean } = {}) {
  const context = await browser.newContext({ viewport, colorScheme: more.dark ? 'dark' : 'light', hasTouch: viewport.width < 800 });
  const page = await context.newPage();
  await page.clock.install();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  if (viewport.width < 800) await page.addInitScript(() => { navigator.share ??= async () => {}; }); // as phones have
  if (more.rem) await page.addInitScript((px) => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${px}px`; }); }, more.rem);
  await page.goto(`${site}#${room}`);
  return page;
}
/** Time passes on the server. (A deployed one takes its own time.) */
const wait = async (ms: number) => { if (server) { await Bun.sleep(50); clock.advance(ms); } };
const shot = (p: Page, name: string) => p.screenshot({ path: `${shots}${name}.png` });
const join_ = async (p: Page, name: string) => { await p.getByLabel('Your name').fill(name); await p.getByRole('button', { name: `Join ${room}` }).click(); await p.waitForSelector('.game'); };
/** The square a player holds, or has a clue out for. */
const mySquare = (p: Page) => p.locator('.square[aria-label$="your square"]').getAttribute('data-square', { timeout: 3000 });
const giveClue = async (p: Page, word: string) => { await p.getByLabel('Your clue').fill(word); await p.getByRole('button', { name: 'Give clue' }).click(); await p.getByText('Your clue for').waitFor(); };
/** The clue on the table, as another player sees it. */
const clue = (p: Page, word: string) => p.locator('.clue b').filter({ hasText: word });
async function guess(p: Page, word: string, square: string) {
  await clue(p, word).waitFor();
  await p.locator(`[data-square=${square}]`).click();
  await p.getByRole('button', { name: `Lock in ${square}` }).waitFor();
  await p.getByRole('button', { name: `Lock in ${square}` }).click();
  await clue(p, word).waitFor({ state: 'detached' });
}
/** `giver` gives a clue and `guesser` guesses it. */
async function turn(giver: Page, guesser: Page, word: string, wrong: boolean) {
  await wait(1000);
  const square = (await mySquare(giver))!;
  let guessed = false;
  await giver.getByLabel('Your clue').fill(word); await giver.getByRole('button', { name: 'Give clue' }).click();
  await guesser.locator('.clue b, .filled > span').filter({ hasText: new RegExp(`^${word}$`) }).first().waitFor({ timeout: 70_000 });
  if (await clue(guesser, word).count()) {
    const held = await mySquare(guesser);
    guessed = true;
    await guess(guesser, word, wrong ? (await guesser.locator(`.square:not(:has(.filled)):not([data-square=${square}], [data-square=${held}])`).first().getAttribute('data-square'))! : square);
  }
  // Until the giver's own page has caught up, too.
  await giver.waitForFunction((was) => document.querySelector('.over, p.mine') || ![was, undefined].includes(document.querySelector<HTMLElement>('.square.yours')?.dataset.square), square);
  return guessed;
}
const noSideways = async (p: Page, what: string) => { check(await p.evaluate(() => { const b = document.querySelector('.game > .board')!.getBoundingClientRect(), s = document.querySelector('.squares')!.getBoundingClientRect(); return s.width > b.width * .5 && Math.abs(s.right - b.right) < 2; }), `${what}: the squares fill their side of the grid`); check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} does not scroll sideways`); };

try {
  const home = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await home.goto(site); await home.waitForSelector('.welcome'); await home.waitForTimeout(300); await shot(home, '0-home');
  await home.getByLabel('Your name').fill('Zed'); await home.getByLabel('Grid size').selectOption('4'); await home.getByRole('button', { name: 'Create the room' }).click(); await home.waitForSelector('.game');
  check((await home.locator('.game .square').count()) === 16, 'a room is created with the grid size chosen on the start page');
  await home.context().close();
  const ana = await open('Ana', { width: 390, height: 844 });
  await shot(ana, '1-door'); await join_(ana, 'Ana'); await ana.waitForTimeout(300); await shot(ana, '2-alone');
  const cy = await open('Cy', { width: 360, height: 640 }, { rem: 21, dark: true }); await join_(cy, 'Cy');
  const ben = await open('Ben', { width: 1280, height: 800 }); await join_(ben, 'Ben');
  await ana.getByText(/Here:.*Ben|Ben is thinking/).waitFor();
  // On a deployed site the squares are random: start the next grid until all three differ.
  while (process.env.URL && new Set([await mySquare(ana), await mySquare(ben), await mySquare(cy)]).size < 3) {
    const words = await cy.locator('.rows').textContent();
    await ana.getByRole('button', { name: 'Menu' }).click(); await ana.getByRole('button', { name: 'Next grid' }).click(); await ana.getByRole('button', { name: 'Start the next grid' }).click();
    for (const p of [ana, ben, cy]) await p.waitForFunction((was) => document.querySelector('.game .rows')!.textContent !== was, words);
  }
  const first = (await mySquare(ana))!;
  if (!process.env.URL) check((await mySquare(ben)) === first, 'Ana and Ben happen to hold the same square');
  if (!process.env.URL) await ben.getByLabel('Your clue').pressSequentially('sand');
  await giveClue(ana, 'sandwich');
  if (!process.env.URL) {
    await clue(ben, 'sandwich').waitFor(); await ben.waitForTimeout(300);
    check((await mySquare(ben)) === first && (await ben.getByLabel('Your clue').inputValue()) === 'sand' && await ben.getByRole('button', { name: 'Give clue' }).isDisabled(), 'Ana gives a clue for it: Ben keeps his, is not told, and has to wait to give one');
    check(!(await ben.getByText(/same square/).count()), 'and nobody hears that it is his square too');
  }
  await cy.getByLabel('Your clue').fill('thunderstorm');
  await cy.getByText('You can give yours once Ana’s is guessed.').waitFor();
  check(await cy.getByRole('button', { name: 'Give clue' }).isDisabled(), 'there is one clue on the table at a time, and the next can be written meanwhile');
  const cys = await mySquare(cy), elsewhere = ['A1', 'B2', 'C3'].find((sq) => sq !== first && sq !== cys)!;
  await cy.locator(`[data-square=${elsewhere}]`).click(); await ana.getByText(`Cy votes ${elsewhere}.`).waitFor(); check(true, 'Ana sees the votes for her clue');
  await ana.getByText('Cy has voted').waitFor();
  for (const [p, n] of [[ana, 'phone'], [ben, 'laptop'], [cy, 'small-dark-large-text']] as const) { await p.waitForTimeout(250); await shot(p, `3-guessing-${n}`); await noSideways(p, n); }
  // Screens about as wide as they are tall, or wider: everything in sight at once, and nothing squeezed.
  for (const [n, width, height] of [['a foldable opened out', 682, 577], ['a larger one', 852, 760], ['the same, turned', 883, 729], ['a laptop', 1280, 680], ['a tablet', 820, 1106]] as const) {
    await ana.setViewportSize({ width, height }); await ana.waitForTimeout(400);
    const m = await ana.evaluate(() => { const q = document.querySelector('.square')!.getBoundingClientRect(); return { fonts: new Set([...document.querySelectorAll('.cols span')].map((w) => getComputedStyle(w).fontSize)).size, side: q.width, square: Math.abs(q.width - q.height) < 1, fits: document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth }; });
    check(m.fonts === 1 && m.square && m.side >= (width < 700 ? 55 : 70) && m.fits, `${n}: squares of ${Math.round(m.side)} pixels, column words all one size, and nothing to scroll to`);
  }
  // The menu is the same narrow sheet on any of them.
  await ana.setViewportSize({ width: 682, height: 577 }); await ana.getByRole('button', { name: 'Menu' }).click(); await ana.waitForTimeout(400); await shot(ana, '6-menu-foldable');
  check(await ana.evaluate(() => { const [head, body] = [...document.querySelectorAll('.menu > *')].map((e) => e.getBoundingClientRect()); return Math.abs(head!.left - body!.left) < 8 && head!.bottom <= body!.top && Math.abs(head!.width - body!.width) < 16; }), 'the menu has its heading above it, and everything in one column');
  await ana.getByRole('button', { name: 'Close' }).click();
  await ana.setViewportSize({ width: 390, height: 844 });

  // What the share button hands over, on the phones.
  const shared = (p: Page) => p.evaluate(async () => {
    const given = new Promise<ShareData>((done) => { navigator.canShare = () => true; navigator.share = async (d) => { done(d!); }; });
    [...document.querySelectorAll<HTMLButtonElement>('.game header button')].find((b) => b.textContent === 'Share')!.click();
    const { text, files } = await given;
    return { text: text!, png: btoa(Array.from(new Uint8Array(await files![0]!.arrayBuffer()), (c) => String.fromCharCode(c)).join('')) };
  });
  const [hers, his] = [await shared(ana), await shared(cy)];
  writeFileSync(`${shots}11-shared.png`, Buffer.from(hers.png, 'base64'));
  check(hers.text.startsWith('My clue is “sandwich”. Where does it go? ') && hers.text.endsWith(`#${room}`) && his.text.startsWith('Ana’s clue is'), 'sharing sends the clue and the link, with a picture');
  check(hers.png === his.png, 'the picture from whoever knows the answer is the same as anyone else’s');
  await cy.screenshot({ path: `${shots}3-small-full.png`, fullPage: true });
  await cy.clock.fastForward(450); await cy.locator(`[data-square=${elsewhere}]`).click(); await ana.getByText(`Cy votes ${elsewhere}.`).waitFor({ state: 'detached' });
  check(!(await ana.locator('.filled, .lost').count()), 'tapping your square again takes the vote away, and never locks it in');
  await cy.locator(`[data-square=${first}]`).click(); await cy.getByRole('button', { name: `Lock in ${first}` }).click();
  await ana.locator(`[data-square=${first}]`).getByText('sandwich').waitFor();
  check((await mySquare(ana)) !== first, 'a right guess fills the square, and Ana gets another');
  check((await cy.getByLabel('Your clue').inputValue()) === 'thunderstorm', 'the clue Cy was writing is still there');
  await cy.getByRole('button', { name: 'Give clue' }).click(); await guess(ben, 'thunderstorm', cys!);
  await ana.getByLabel('Your clue').fill('Sandwich'); await ana.getByRole('button', { name: 'Give clue' }).click(); await ana.getByText('has already been a clue in this grid').waitFor();
  check((await ana.getByLabel('Your clue').inputValue()) === 'Sandwich', 'a clue cannot be repeated in the same grid, and what was typed stays to be changed');

  await ben.getByText('Clues so far').click(); await ben.locator('.log li').nth(1).waitFor();
  check((await ben.locator('.log li').first().innerText()).replace(/\s+/g, ' ') === `thunderstorm ${cys} Cy’s clue: Ben`, 'the clues so far can be looked back at, newest first');
  await ben.reload(); await ben.locator('.log li').first().waitFor({ timeout: 8000 }); check(true, 'and stay open once opened'); await shot(ben, '13-log-laptop');
  await cy.getByText('Clues so far').click(); await cy.screenshot({ path: `${shots}13-log-small.png`, fullPage: true }); await cy.getByText('Clues so far').click();
  // A reload, and nobody notices.
  const [square, before] = [(await mySquare(ana))!, await ben.locator('.people').textContent()];
  await ana.reload(); await ana.waitForSelector('.game');
  check((await mySquare(ana)) === square && (await ben.locator('.people').textContent()) === before, 'a reload keeps the square, and the others see no change');

  // Cy vanishes, and the other two play on to the end, with one wrong guess.
  await cy.context().close(); await (server ? wait(6000) : Bun.sleep(6000)); // (until he counts as away, or the others may be dealt the same square)
  let missed = '';
  for (let i = 0; !(await ana.locator('.over').count()); i++) if (await turn(ana, ben, `clue${i}`, !missed)) missed ||= `clue${i}`;
  const score = await ben.locator('.over h2').textContent();
  check(score === '24 of 25 right', `the game reaches its end without Cy: ${score}`);
  check((await ana.locator('.missed > span').textContent()) === missed, 'the end shows where the missed clue belonged');
  await ana.waitForTimeout(400); await shot(ana, '5-over-phone'); await shot(ben, '5-over-laptop');
  // Ana goes back over it by herself: a guess of her own at the first clue, then the answer.
  await ana.getByRole('link', { name: 'Go back over this grid' }).click();
  await ana.getByText('Clue 1 of 25').waitFor(); await ana.getByText('Where would you have put it?').waitFor(); await ana.waitForTimeout(400); await shot(ana, '9-review-clue');
  await ana.locator(`[data-square=${elsewhere}]`).click(); await ana.getByText(`You said ${elsewhere}. It was ${first}`).waitFor(); await ana.waitForTimeout(700); await shot(ana, '9-review-answer');
  check(true, 'a past grid can be gone through clue by clue, guessing for yourself first');
  await ana.getByRole('button', { name: 'Next clue' }).click(); await ana.getByText('Clue 2 of 25').waitFor();
  await ana.reload(); await ana.getByText('Clue 2 of 25').waitFor(); check(true, 'and picked up again later where you were');
  for (let i = 2; i <= 25; i++) { await ana.getByRole('button', { name: 'Show the answer' }).click(); await ana.getByRole('button', { name: i < 25 ? 'Next clue' : 'See how it went' }).click(); }
  await ana.getByText('On your own you got 0 of the 1 you tried.').waitFor(); await ana.waitForTimeout(300); await shot(ana, '9-review-end');
  await ana.getByRole('link', { name: 'All past grids' }).click(); await ana.locator('.grids a').first().waitFor(); await shot(ana, '9-past');
  await ana.getByRole('link', { name: 'Go to the room' }).click(); await ana.waitForSelector('.game .over');
  await ben.getByLabel('Grid size').selectOption('4'); await ben.getByText('New word cards are dealt.').waitFor(); await ben.getByRole('button', { name: 'Next grid' }).click();
  await ana.waitForFunction(() => document.querySelectorAll('.game .square').length === 16);
  check(true, 'a new grid of another size reaches everyone');
  await ana.getByRole('button', { name: 'Menu' }).click(); await ana.waitForTimeout(200); await shot(ana, '6-menu');
  await ana.getByRole('link', { name: 'Go to your rooms' }).click(); await ana.waitForSelector('.welcome'); await wait(6000);
  await ben.getByText(/Away:.*Ana/).waitFor({ timeout: 15000 });
  check(true, 'going to the start page leaves you in the room, shown as away');
  await ana.waitForTimeout(200); await ana.screenshot({ path: `${shots}7-rooms.png`, fullPage: true });
  await ana.getByRole('link', { name: room }).click(); await ben.getByText(/Here:.*Ana|Ana is thinking/).waitFor();
  await ana.getByRole('button', { name: 'Menu' }).click(); await ana.getByRole('link', { name: 'Go to your rooms' }).click();
  await ana.getByRole('button', { name: `Leave ${room} for good` }).click(); await ana.waitForTimeout(150); await ana.screenshot({ path: `${shots}8-leave.png`, fullPage: true });
  await ana.getByRole('button', { name: 'Leave for good', exact: true }).click();
  await ben.getByText('Ana left for good.').waitFor();
  await ana.getByRole('link', { name: room }).waitFor({ state: 'detached' });
  check(!(await ben.getByText(/Away:.*Ana/).count()), 'leaving for good gives up your place and takes the room off your list');
  await ana.goBack(); await ana.getByRole('button', { name: `Join ${room}` }).waitFor(); await ana.waitForTimeout(600);
  check(!(await ben.locator('.people').textContent())!.includes('Ana'), 'the Back button does not put you back in it');
  await ana.getByRole('button', { name: `Join ${room}` }).click(); await ben.getByText(/Here:.*Ana|Ana is thinking/).waitFor();
  const tab = await ana.context().newPage(); await tab.goto(`${site}#${room}`); await tab.waitForSelector('.game');
  await tab.getByRole('button', { name: 'Menu' }).click(); await tab.getByRole('button', { name: `Leave ${room} for good` }).click(); await tab.getByRole('button', { name: 'Leave for good', exact: true }).click();
  await tab.waitForSelector('.welcome'); await ana.waitForSelector('.welcome');
  check(!(await ana.getByRole('link', { name: room }).count()), 'joining again works, and leaving in one tab leaves in every tab');
  // An iPhone's Home Screen app has none of Safari's storage.
  const iPhone = async (app: boolean, address: string) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' });
    const page = await context.newPage();
    if (app) await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    page.on('pageerror', (e) => errors.push(`iPhone: ${e.message}`));
    await page.goto(address);
    return page;
  };
  const safari = await iPhone(false, `${site}#${room}`); await join_(safari, 'Eve');
  const eves = await mySquare(safari);
  await safari.getByRole('button', { name: 'Menu' }).click(); await safari.waitForTimeout(400); await shot(safari, '10-iphone-menu');
  await safari.getByRole('button', { name: 'Add to Home Screen' }).click(); await safari.getByText('come with it').waitFor(); await shot(safari, '10-iphone-add');
  const address = safari.url(), app = await iPhone(true, address);
  await app.getByRole('link', { name: room }).waitFor(); await app.waitForTimeout(300); await shot(app, '10-iphone-app');
  check(!(await app.locator('.offer').count()) && await safari.goto(site).then(() => safari.locator('.offer').waitFor()).then(() => true), 'a browser that can add the game offers to, and the app itself does not');
  await safari.getByRole('button', { name: 'No thanks' }).click(); await safari.reload(); await safari.locator('.welcome nav').waitFor(); check(!(await safari.locator('.offer').count()), 'and “No thanks” is remembered');
  await app.getByRole('button', { name: 'Menu' }).click(); await app.getByLabel('Your name').fill('Evie'); await app.getByRole('button', { name: 'Save' }).click();
  check(!app.url().includes('me='), 'an app on a Home Screen starts with the rooms of the browser it was added from');
  await app.getByRole('link', { name: room }).click(); await app.waitForSelector('.game');
  check((await mySquare(app)) === eves && await app.locator('.people').getByText('Ev').count() === 0, 'and is the same player there, with the same square');
  check(!(await app.getByRole('button', { name: 'Add to Home Screen' }).count()), 'an app is not asked to add itself again');
  const friend = await iPhone(false, address); await friend.getByText('come with it').waitFor(); await friend.waitForFunction((was) => location.href !== was, address);
  await friend.goto(`${site}#${room}`); await friend.reload(); await friend.getByRole('button', { name: `Join ${room}` }).waitFor();
  check(true, 'but the same address opened in someone else’s browser does not make them that player');

  // The same name again, on another device: the same person, if they say so.
  const second = await iPhone(false, `${site}#${room}`); await second.getByLabel('Your name').fill('evie'); await second.getByRole('button', { name: `Join ${room}` }).click();
  await second.getByText(`Evie is already in ${room}. Is that you?`).waitFor(); await shot(second, '12-is-it-you');
  await second.getByRole('button', { name: 'Yes, that’s me' }).click(); await second.waitForSelector('.game');
  check(await ben.locator('.people').getByText('Evie', { exact: true }).count() === 1 && (await mySquare(second)) === eves && !(await second.getByText('Is that you?').count()), 'the same name on another device is the same player, after asking');
  const stranger = await iPhone(false, `${site}#${room}`); await join_(stranger, 'Gus');
  await stranger.getByRole('button', { name: 'Menu' }).click(); await stranger.getByLabel('Your name').fill('evie'); await stranger.getByRole('button', { name: 'Save' }).click();
  await stranger.getByText('Is that you?').waitFor(); await shot(stranger, '12-is-it-you-in-the-game'); await stranger.getByRole('button', { name: 'No, someone else' }).click(); await stranger.getByLabel('Another name').fill('Gustav'); await stranger.getByRole('button', { name: 'Use this name' }).click();
  await ben.locator('.people').getByText('Gustav').waitFor(); await stranger.locator('dialog').waitFor({ state: 'detached' });
  check((await mySquare(stranger)) !== null, 'and someone else takes another name');
  await stranger.context().close();

  // A connection that dies without a word: a move made on it is made again on the next.
  if (server) {
    const line = async (name: string, page: Page) => { await page.goto(`${site}#line`); await page.getByLabel('Your name').fill(name); await page.getByRole('button', { name: 'Join line' }).click(); await page.waitForSelector('.game'); };
    const p = await iPhone(false, 'about:blank'), q = await iPhone(false, 'about:blank'); let dead = false, made = 0;
    await p.routeWebSocket(/\/play/, (ws) => { const real = ws.connectToServer(), broken = made++ < 1; ws.onMessage((m) => { if (!(dead && broken)) real.send(m); }); real.onMessage((m) => { if (!(dead && broken)) ws.send(m); }); });
    await line('Dot', p); await line('Eli', q); dead = true;
    await p.getByLabel('Your clue').fill('zephyr'); await p.getByRole('button', { name: 'Give clue' }).click(); await q.locator('.clue b').getByText('zephyr').waitFor({ timeout: 12_000 });
    check(made === 2, 'a clue given on a dead connection still arrives, on the next one');
    await p.context().close(); await q.context().close();
  }

  // A tab in the background is let go, and is back without a word when it is looked at.
  if (server) {
    const tab = await iPhone(false, `${site}#alone`); await tab.getByLabel('Your name').fill('Fay'); await tab.getByRole('button', { name: 'Join alone' }).click(); await tab.waitForSelector('.game');
    const show = (state: string) => tab.evaluate((s) => { Object.defineProperty(document, 'visibilityState', { value: s, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, state);
    const there = async () => ((await (await fetch(`${site}healthz`)).json()) as { connections: number }).connections, before = await there();
    await show('hidden'); await wait(6 * 60_000); await Bun.sleep(300);
    const without = await there();
    check(without < before, 'a room only open in a background tab is disconnected');
    await tab.evaluate(() => { (window as any).said = ''; setInterval(() => { (window as any).said += document.querySelector('.news')?.textContent ?? ''; }, 1); });
    await show('visible'); for (let i = 0; i < 500 && await there() <= without; i++) await Bun.sleep(20); await Bun.sleep(300); await tab.getByLabel('Your clue').fill('hello'); await tab.getByRole('button', { name: 'Give clue' }).click(); await tab.getByText('Your clue for').waitFor();
    check(!/quiet/.test(await tab.evaluate(() => (window as any).said)), 'and comes straight back, without a message, when it is looked at');
  }

  // An app that is never closed still gets the new page.
  await app.route('**/build.txt', (r) => r.fulfill({ body: '0123456789abcdef' }));
  const seen = (state: string) => app.evaluate((s) => { Object.defineProperty(document, 'visibilityState', { value: s, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, state);
  await app.evaluate(() => { const then = Date.now(); Date.now = () => then + 120_000; (window as any).old = true; });
  await seen('hidden'); await seen('visible');
  await app.waitForFunction(() => !(window as any).old && document.querySelector('.game'));
  check((await mySquare(app)) === eves, 'coming back to a page that has been updated loads the new one, in the same place');

  check(!errors.length, `no page errors ${errors.join(' | ')}`);
  console.log(`\nAll ${checks} checks passed.`);
} catch (e) {
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: `${shots}fail-${i}.png` }).catch(() => {});
  console.error(e); process.exitCode = 1;
} finally { await browser.close(); await server?.stop(); rmSync(dir, { recursive: true, force: true }); }
