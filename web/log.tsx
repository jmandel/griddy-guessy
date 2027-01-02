// What has been played in this grid, for whoever was away or wants to look
// back. Closed until they open it, and then it stays as they left it.
import { useState } from 'preact/hooks';
import { label, type View } from '../core/game.ts';
import { keepLogOpen, logOpen } from './device.ts';

export function Log({ view }: { view: View }) {
  const [open] = useState(logOpen);
  if (!view.log.length) return null;
  return (
    <details class="log" open={open} onToggle={(e) => keepLogOpen(e.currentTarget.open)}>
      <summary>Clues so far</summary>
      <ol>{view.log.toReversed().map((t) => (
        <li key={t.word} class={t.right ? '' : 'wrongly'}>
          <b>{t.word}</b><span>{t.right ? label(view, t.guess) : `not ${label(view, t.guess)}`}</span>
          <small>{t.name}’s clue, {t.right ? 'guessed' : 'missed'} by {t.guesser}</small>
        </li>
      ))}</ol>
    </details>
  );
}
