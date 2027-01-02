// The board as a picture to send people: what everyone in the room can see,
// and so never whose square is where, even when whoever shares it knows.
import { label, type View } from '../core/game.ts';

const INK = '#12173a', QUIET = '#565d7e', LINE = '#c3cae0', ACROSS = '#8db9ff', DOWN = '#ffe04a', TILE = '#e8eefc', EDGE = '#bccbf0';
const WIDTH = 1080, PAD = 56, SIDE = 306, HEAD = 332;

/** `address`: the room's, without the https. */
export async function picture(view: View, room: string, address: string): Promise<Blob | null> {
  const { clue, size: n } = view, cell = (WIDTH - 2 * PAD - SIDE) / n, x0 = PAD + SIDE;
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d')!;
  // (Nothing waits for the network here: the page is already set in it.)
  await document.fonts.load('700 condensed 20px Archivo').catch(() => {});

  /** Write a text no wider than `room`, smaller if it has to be. */
  const write = (text: string, x: number, y: number, px: number, most: number, { weight = 600, stretch = 'condensed', color = INK, align = 'left' as CanvasTextAlign } = {}) => {
    const set = (size: number) => { g.font = `${weight} ${stretch} ${size}px Archivo, system-ui, sans-serif`; return g.measureText(text).width; };
    const wide = set(px), fits = wide > most ? px * most / wide : px;
    set(fits);
    g.fillStyle = color; g.textAlign = align; g.fillText(text, x, y);
    return fits;
  };

  const heading = clue ? 312 : 210, y0 = heading + HEAD;
  canvas.width = WIDTH; canvas.height = y0 + cell * n + 128;
  g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);

  // What it is about: the clue, or how the grid is going.
  const score = view.over ? `${view.solved.length} of ${n * n} right` : `${view.solved.length} right, ${view.left} left`;
  if (clue) {
    write(`${clue.name}’s clue`, PAD, 92, 44, WIDTH - 2 * PAD, { stretch: 'normal', weight: 500, color: QUIET });
    write(clue.word, PAD - 6, 236, 176, WIDTH - 2 * PAD, { weight: 800, stretch: clue.word.length > 11 ? 'extra-condensed' : 'condensed' });
  } else {
    write(room, PAD - 3, 112, 92, WIDTH - 2 * PAD, { weight: 800 });
    write(score, PAD, 170, 40, WIDTH - 2 * PAD, { stretch: 'normal', weight: 500, color: QUIET });
  }

  // The words: rows on the blue ink, columns on the yellow.
  g.textBaseline = 'middle';
  g.fillStyle = ACROSS; g.fillRect(PAD, y0, SIDE, cell * n);
  g.fillStyle = DOWN; g.fillRect(x0, heading, cell * n, HEAD);
  for (let i = 0; i < n; i++) {
    const mid = y0 + cell * (i + .5);
    write(String(i + 1), PAD + 38, mid, 50, 60, { weight: 800, align: 'center', stretch: 'normal' });
    write(view.rows[i]!, PAD + 74, mid, 44, SIDE - 88, { stretch: 'normal' });
    write('ABCDE'[i]!, x0 + cell * (i + .5), y0 - 34, 50, 60, { weight: 800, align: 'center', stretch: 'normal' });
    g.save(); g.translate(x0 + cell * (i + .5), y0 - 72); g.rotate(-Math.PI / 2);
    write(view.cols[i]!, 0, 0, 44, HEAD - 88, { stretch: 'normal' });
    g.restore();
  }
  g.strokeStyle = LINE; g.lineWidth = 2; g.beginPath();
  for (let i = 0; i <= n; i++) { g.moveTo(x0, y0 + cell * i); g.lineTo(x0 + cell * n, y0 + cell * i); g.moveTo(x0 + cell * i, y0); g.lineTo(x0 + cell * i, y0 + cell * n); }
  g.stroke();

  const tile = (square: number, word: string, right: boolean) => {
    const x = x0 + cell * (square % n), y = y0 + cell * Math.floor(square / n), mid = x + cell / 2;
    g.beginPath(); g.roundRect(x + 5, y + 5, cell - 10, cell - 10, cell * .07);
    if (right) { g.fillStyle = TILE; g.fill(); }
    g.strokeStyle = right ? EDGE : LINE; g.stroke();
    const color = right ? INK : QUIET;
    write(label(view, square), mid, y + cell * .4, cell * .4, cell, { weight: right ? 800 : 500, stretch: 'semi-condensed', align: 'center', color });
    // As wide as fits without being any smaller.
    const stretch = ['normal', 'semi-condensed', 'condensed'].find((s) => { g.font = `600 ${s} ${cell * .2}px Archivo`; return g.measureText(word).width <= cell * .86; }) ?? 'extra-condensed';
    const px = write(word, mid, y + cell * .76, cell * .2, cell * .86, { align: 'center', color, stretch });
    if (!right) { const w = g.measureText(word).width; g.fillStyle = QUIET; g.fillRect(mid - w / 2, y + cell * .76, w, px * .09); }
  };
  for (const s of view.solved) tile(s.square, s.word, true);
  for (const m of view.missed) if (m.square !== null) tile(m.square, m.word, false);

  const foot = canvas.height - 62;
  const end = clue ? score : 'Griddy Guessy';
  write(end, WIDTH - PAD, foot, 36, 300, { stretch: 'normal', weight: 500, color: QUIET, align: 'right' });
  write(address, PAD, foot, 36, WIDTH - 2 * PAD - 320, { stretch: 'semi-condensed', weight: 650 });
  return new Promise((done) => canvas.toBlob(done, 'image/png'));
}
