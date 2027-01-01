// A whole game in real browsers, through the page only: Ana on a phone, Ben on
// a laptop, Cy on a small phone with large text. Screenshots go to test/shots.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { newRoom, step } from '../core/game.ts';
import { serve } from '../server/server.ts';
import { fileStore } from '../server/store.ts';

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
const server = process.env.URL ? null : serve({ port: 0, store: fileStore(dir), origins: [], webDir: 'dist', seed });
const site = process.env.URL ?? `http://localhost:${server!.port}/`;
const room = `test-${Date.now().toString(36)}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/usr/bin/chromium' });
const errors: string[] = [];
let checks = 0;
const check = (ok: unknown, what: string) => { checks++; if (!ok) throw new Error(`FAILED: ${what}`); console.log(`ok  ${what}`); };

async function open(name: string, viewport: { width: number; height: number }, more: { rem?: number; dark?: boolean } = {}) {
  const context = await browser.newContext({ viewport, colorScheme: more.dark ? 'dark' : 'light', hasTouch: viewport.width < 800 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  if (more.rem) await page.addInitScript((px) => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${px}px`; }); }, more.rem);
  await page.goto(`${site}#${room}`);
  return page;
}
const shot = (p: Page, name: string) => p.screenshot({ path: `${shots}${name}.png` });
const join_ = async (p: Page, name: string) => { await p.getByLabel('Your name').fill(name); await p.getByRole('button', { name: `Join ${room}` }).click(); await p.waitForSelector('.game'); };
/** The square a player holds, or has a clue out for. */
const mySquare = (p: Page) => p.locator('.square[aria-label$="your square"]').getAttribute('data-square', { timeout: 3000 });
const giveClue = async (p: Page, word: string) => { await p.getByLabel('Your clue').fill(word); await p.getByRole('button', { name: 'Give clue' }).click(); await p.getByText('Your clue for').waitFor(); };
const choose = (p: Page, word: string) => p.locator('.clues button').filter({ hasText: word }).click();
async function guess(p: Page, word: string, square: string) {
  await choose(p, word);
  await p.locator(`[data-square=${square}]`).click();
  await p.getByRole('button', { name: `Lock in ${square}` }).waitFor();
  await p.waitForTimeout(450); await p.locator(`[data-square=${square}]`).click(); // tapping it again locks it in
  await p.locator('.guessingClue').waitFor({ state: 'detached' });
}
/** `giver` gives a clue and `guesser` guesses it, unless it was filled in because both held the square. */
async function turn(giver: Page, guesser: Page, word: string, wrong: boolean) {
  const square = (await mySquare(giver))!;
  let guessed = false;
  await giver.getByLabel('Your clue').fill(word); await giver.getByRole('button', { name: 'Give clue' }).click();
  await guesser.locator('.clues button b, .filled > span').filter({ hasText: new RegExp(`^${word}$`) }).first().waitFor({ timeout: 70_000 });
  if (await guesser.locator('.clues button').filter({ hasText: word }).count()) {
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
  const ana = await open('Ana', { width: 390, height: 844 });
  await shot(ana, '1-door'); await join_(ana, 'Ana'); await ana.waitForTimeout(300); await shot(ana, '2-alone');
  const cy = await open('Cy', { width: 360, height: 640 }, { rem: 21, dark: true }); await join_(cy, 'Cy');
  const ben = await open('Ben', { width: 1280, height: 800 }); await join_(ben, 'Ben');
  await ana.getByText('Ben is thinking').waitFor();
  // On a deployed site the squares are random: start the next grid until all three differ.
  while (process.env.URL && new Set([await mySquare(ana), await mySquare(ben), await mySquare(cy)]).size < 3) {
    const words = await cy.locator('.rows').textContent();
    await ana.getByRole('button', { name: 'Menu' }).click(); await ana.getByRole('button', { name: 'Next grid' }).click(); await ana.getByRole('button', { name: 'Start the next grid' }).click();
    for (const p of [ana, ben, cy]) await p.waitForFunction((was) => document.querySelector('.game .rows')!.textContent !== was, words);
  }
  const first = (await mySquare(ana))!;
  if (!process.env.URL) check((await mySquare(ben)) === first, 'Ana and Ben happen to hold the same square');
  if (!process.env.URL) await ben.getByLabel('Your clue').pressSequentially('sand');
  await giveClue(ana, 'sandwich'); await giveClue(cy, 'thunderstorm');
  if (!process.env.URL) {
    await ben.getByText(`gave a clue for ${first} before you did`).waitFor();
    await ben.keyboard.type('castle'); await ben.keyboard.press('Enter'); await ben.waitForTimeout(200); await shot(ben, '3-interrupted');
    check((await cy.locator('.clues button').count()) === 1, 'the rest of a word typed for a taken square is not sent for the next one');
    await ben.getByRole('button', { name: 'Show my new square' }).click();
    await ben.getByText(`You had ${first} too`).waitFor();
    check((await mySquare(ben)) !== first, 'Ana gives a clue first, so Ben is told and gets another square');
    check(!(await ben.locator('.clues button').filter({ hasText: 'sandwich' }).count()), 'Ben is not asked to guess a clue he knows');
  }
  await choose(cy, 'sandwich');
  const elsewhere = first === 'A1' ? 'B2' : 'A1';
  await cy.locator(`[data-square=${elsewhere}]`).click(); await ana.getByText(`Cy votes ${elsewhere}`).waitFor(); check(true, 'Ana sees the votes for her clue');
  await choose(ben, 'thunderstorm'); await ben.locator(`[data-square=${first}]`).click();
  for (const [p, n] of [[ana, 'phone'], [ben, 'laptop'], [cy, 'small-dark-large-text']] as const) { await p.waitForTimeout(250); await shot(p, `3-guessing-${n}`); await noSideways(p, n); }
  await cy.screenshot({ path: `${shots}3-small-full.png`, fullPage: true });
  await ben.getByRole('button', { name: 'Not now' }).click();
  await cy.locator(`[data-square=${first}]`).click(); await cy.getByRole('button', { name: `Lock in ${first}` }).click();
  await ana.locator(`[data-square=${first}]`).getByText('sandwich').waitFor();
  check((await mySquare(ana)) !== first, 'a right guess fills the square, and Ana gets another');
  await guess(ben, 'thunderstorm', (await mySquare(cy))!);

  // A reload, and nobody notices.
  const [square, before] = [(await mySquare(ana))!, await ben.locator('.people').textContent()];
  await ana.reload(); await ana.waitForSelector('.game');
  check((await mySquare(ana)) === square && (await ben.locator('.people').textContent()) === before, 'a reload keeps the square, and the others see no change');

  // Cy vanishes, and the other two play on to the end, with one wrong guess.
  await cy.context().close();
  let missed = '';
  for (let i = 0; !(await ana.locator('.over').count()); i++) if (await turn(ana, ben, `clue${i}`, !missed)) missed ||= `clue${i}`;
  const score = await ben.locator('.over h2').textContent();
  check(score === '24 of 25 right', `the game reaches its end without Cy: ${score}`);
  check((await ana.locator('.missed > span').textContent()) === missed, 'the end shows where the missed clue belonged');
  await ana.waitForTimeout(400); await shot(ana, '5-over-phone'); await shot(ben, '5-over-laptop');
  await ben.getByRole('button', { name: 'Play 4 by 4' }).click();
  await ana.waitForFunction(() => document.querySelectorAll('.game .square').length === 16);
  check(true, 'a new grid of another size reaches everyone');
  await ana.getByRole('button', { name: 'Menu' }).click(); await ana.waitForTimeout(200); await shot(ana, '6-menu');
  await ana.getByRole('button', { name: 'Leave the room' }).click(); await ana.waitForSelector('.welcome');
  await ben.getByText('Ana left.').waitFor();
  check(true, 'leaving is seen at once');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
  console.log(`\nAll ${checks} checks passed.`);
} catch (e) {
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: `${shots}fail-${i}.png` }).catch(() => {});
  console.error(e); process.exitCode = 1;
} finally { await browser.close(); await server?.stop(); rmSync(dir, { recursive: true, force: true }); }
