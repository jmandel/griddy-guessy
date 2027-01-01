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
  const stretch = longestWord(word) >= 9 ? 62 : 75;
  return (
    <span class={`tile ${missed ? 'missed' : lost ? 'lost' : 'filled'}`}>
      <b>{name}</b>
      <span style={{ fontStretch: `${stretch}%`, '--w': measure(word, stretch).toFixed(3) }}>{word}</span>
    </span>
  );
}

/** A word beside the grid, as large as there is room for. */
function Word({ text }: { text: string }) {
  const stretch = longestWord(text) >= 9 ? 66 : 80, parts = text.split(' ');
  const width = Math.max(...parts.map((w) => measure(w, stretch)));
  return <span class={parts.length > 1 ? 'two' : ''} style={{ fontStretch: `${stretch}%`, '--w': width.toFixed(3), '--whole': (parts.length > 1 ? measure(text, stretch) : width).toFixed(3) }}>{text}</span>;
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
      <div class="cols">{cols.map((w, i) => <div key={w} style={{ '--i': i }}><Word text={w} /><small>{'ABCDE'[i]}</small></div>)}</div>
      <div class="rows">{rows.map((w, i) => <div key={w} style={{ '--i': i }}><small>{i + 1}</small><Word text={w} /></div>)}</div>
      <div class="squares">
        <svg viewBox={`0 0 ${size} ${size}`} preserveAspectRatio="none" aria-hidden="true"><path d={lines} /></svg>
        <i class="band across" /><i class="band down" /><i class="band cross" />
        {children}
      </div>
    </div>
  );
}
