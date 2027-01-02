// The grid as it is drawn: two bands of ink, one through a row and one
// through a column, printed over ruled white paper. The bands mark the
// crossing in question, and slide when that changes.
import type { ComponentChildren } from 'preact';
import { useEffect, useReducer, useRef } from 'preact/hooks';
import type { Square } from '../core/game.ts';

const longestWord = (text: string) => Math.max(...text.split(/[\s-]+/).map((w) => w.length));

/** A played card: its coordinate, large, and the clue as large as fits
 *  (`--w` is the word's measured width in ems). */
export function Tile({ name, word, missed, lost }: { name: string; word: string; missed?: boolean; lost?: boolean }) {
  useFonts();
  // (4.5 ems are as wide as the card, at its largest size.)
  const stretch = [100, 88, 75].find((s) => measure(word, s) <= 4.5) ?? 62;
  return (
    <span class={`tile ${missed ? 'missed' : lost ? 'lost' : 'filled'}`}>
      <b>{name}</b>
      <span style={{ fontStretch: `${stretch}%`, '--w': measure(word, stretch).toFixed(3) }}>{word}</span>
    </span>
  );
}

/** A word beside the grid, or standing on end above it: never set narrow,
 *  which is harder to read. Two words may take two lines beside the grid. */
function Word({ text, above }: { text: string; above?: boolean }) {
  const width = Math.max(...(above ? [text] : text.split(' ')).map((w) => measure(w, 100)));
  return <span style={{ '--w': width.toFixed(3) }}>{text}</span>;
}

/** How wide a text is in ems, set as narrow as its length calls for. */
export function useFit(text: string, normal: number) {
  useFonts();
  const stretch = longestWord(text) >= 11 ? 64 : normal;
  return { stretch, width: measure(text, stretch) };
}

/** Draw again once the fonts are here, because text is measured to fit. */
function useFonts() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { if (document.fonts.status !== 'loaded') void document.fonts.ready.then(() => again(0)); }, []);
}

const widths = new Map<string, number>();
let ruler: HTMLElement | null = null;
function measure(word: string, stretch: number): number {
  const key = `${stretch} ${word}`, known = widths.get(key);
  if (known) return known;
  ruler ??= document.body.appendChild(Object.assign(document.createElement('span'), { className: 'ruler' }));
  ruler.style.fontStretch = `${stretch}%`;
  ruler.textContent = word;
  const ems = ruler.getBoundingClientRect().width / 100;
  if (document.fonts.status === 'loaded') widths.set(key, ems);
  return ems;
}

interface Props {
  rows: string[];
  cols: string[];
  /** The crossing the bands mark, if any. */
  crossing: Square | null;
  /** How often the word cards have been turned: they move as real ones would. */
  turn?: number;
  class?: string;
  children: ComponentChildren;
}

export function Board({ rows, cols, crossing, turn = 0, class: cls = '', children }: Props) {
  const size = rows.length;
  // With nothing to mark, the bands fade where they are, and come back where
  // they are needed. They slide only from one crossing to another.
  const was = useRef<{ at: Square; shown: boolean }>({ at: 0, shown: false });
  const at = Math.min(crossing ?? was.current.at, size ** 2 - 1);
  const arriving = crossing !== null && !was.current.shown;
  useEffect(() => { was.current = { at, shown: crossing !== null }; });
  const lines = Array.from({ length: size + 1 }, (_, i) => `M0 ${i}H${size}M${i} 0V${size}`).join('');
  useFonts();
  return (
    <div class={`board ${['dealt', 'turned', 'flipped', 'turned'][turn]} ${crossing === null ? 'plain' : arriving ? 'bandsArrive' : ''} ${cls}`} style={{ '--n': size, '--r': Math.floor(at / size), '--c': at % size }}>
      <div class="cols">{cols.map((w, i) => <div key={w} style={{ '--i': i }}><Word above text={w} /><small>{'ABCDE'[i]}</small></div>)}</div>
      <div class="rows">{rows.map((w, i) => <div key={w} style={{ '--i': i }}><small>{i + 1}</small><Word text={w} /></div>)}</div>
      <div class="squares">
        <svg viewBox={`0 0 ${size} ${size}`} preserveAspectRatio="none" aria-hidden="true"><path d={lines} /></svg>
        <i class="band across" /><i class="band down" /><i class="band cross" />
        {children}
      </div>
    </div>
  );
}
