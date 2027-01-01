// The grid as it is drawn: two bands of ink, one through a row and one
// through a column, over squares on white paper. The bands mark the crossing
// in question, and slide when that changes.
import type { ComponentChildren } from 'preact';
import type { Square } from '../core/game.ts';

/** Text set to fit its place: longer words are narrower before they are
 *  smaller (Archivo has a width axis). `--w` is the text's width in ems. */
export function Fit({ text, class: cls = '' }: { text: string; class?: string }) {
  const n = Math.max(3, ...text.split(/[\s-]+/).map((w) => w.length));
  const [stretch, em] = n <= 4 ? [100, 0.62] : n <= 6 ? [88, 0.56] : n <= 8 ? [76, 0.5] : [62, 0.43];
  return <span class={`fit ${cls}`} style={{ fontStretch: `${stretch}%`, '--w': (n * em).toFixed(2) }}>{text}</span>;
}

interface Props {
  rows: string[];
  cols: string[];
  /** The crossing the bands mark, if any. */
  crossing: Square | null;
  class?: string;
  children: ComponentChildren;
}

export function Board({ rows, cols, crossing, class: cls = '', children }: Props) {
  const size = rows.length, r = crossing === null ? 0 : Math.floor(crossing / size), c = crossing === null ? 0 : crossing % size;
  const on = (i: number, at: number) => (crossing !== null && i === at ? 'on' : '');
  return (
    <div class={`board ${crossing === null ? 'plain' : ''} ${cls}`} style={{ '--n': size, '--r': r, '--c': c }}>
      <div class="cols">{cols.map((w, i) => <div key={w} class={on(i, c)}><Fit text={w} /><small>{'ABCDE'[i]}</small></div>)}</div>
      <div class="rows">{rows.map((w, i) => <div key={w} class={on(i, r)}><small>{i + 1}</small><Fit text={w} /></div>)}</div>
      <div class="squares"><i class="band across" /><i class="band down" />{children}</div>
    </div>
  );
}
