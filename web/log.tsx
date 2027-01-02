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
          <small>{t.name}’s clue{t.voters.length > 0 && ': '}{t.voters.toSorted((a, b) => rank(a) - rank(b)).map((v, i) => <>{i > 0 && ', '}<Voter key={v.name} {...v} locked={v.name === t.guesser} /></>)}</small>
        </li>
      ))}</ol>
      <p><Voter name="Bold" right locked={false} /> was right, <Voter name="faint" right={false} locked={false} /> was wrong, and <Voter name="underlined" right={null} locked /> locked it in.{view.log.some((t) => t.voters.some((v) => v.right === null)) && <> <Voter name="Plain" right={null} locked={false} /> voted for a different square than the one locked in. You will see who was right when the grid is over.</>}</p>
    </details>
  );
}

/** Right first, then those not told yet, then wrong. */
const rank = ({ right }: { right: boolean | null }) => (right ? 0 : right === null ? 1 : 2);

const Voter = ({ name, right, locked }: { name: string; right: boolean | null; locked: boolean }) =>
  <i class={`${right ? 'was' : right === null ? '' : 'wasnt'} ${locked ? 'locked' : ''}`}>{name}</i>;
