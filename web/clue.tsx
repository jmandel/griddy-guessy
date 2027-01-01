// The clue on the table: what everyone is looking at and talking about, so it
// is the headline of the page, for whoever gave it too.
import { label, type Square, type View } from '../core/game.ts';
import { useFit } from './board.tsx';

interface Props {
  view: View;
  lockIn(square: Square): void;
}

export function ClueOnTable({ view, lockIn }: Props) {
  const { clue } = view;
  if (!clue) return null;
  const facts = [
    ...(clue.knew.length ? [`${clue.knew.join(' and ')} had the same square.`] : []),
    ...clue.picks.filter((p) => !p.you).map((p) => `${p.name} votes ${label(view, p.square)}.`),
  ].join(' ');
  return (
    <section key={clue.mine ? 'mine' : clue.id} class="clue">
      <h2><small>{clue.mine ? `Your clue for ${label(view, clue.square!)}` : `${clue.name}’s clue`}</small><Word key={clue.word} text={clue.word} /></h2>
      {facts && <p>{facts}</p>}
      {clue.mine ? !clue.picks.length && <p>Someone else has to guess it.</p>
        : clue.youKnew ? <p>You had {label(view, clue.square!)} too, so the others guess this one.</p>
        : <Guessing view={view} lockIn={lockIn} />}
    </section>
  );
}

export function Word({ text }: { text: string }) {
  const { stretch, width } = useFit(text, 78);
  return <b style={{ fontStretch: `${stretch}%`, '--w': width.toFixed(3) }}>{text}</b>;
}

function Guessing({ view, lockIn }: Props) {
  const yours = view.clue!.picks.find((p) => p.you)?.square;
  if (yours === undefined) return <p>Tap a square to vote for it.</p>;
  return (
    <div class="voted">
      <p>Everyone sees your vote. Tap {label(view, yours)} again to take it away. Each clue gets one guess.</p>
      <div class="line"><button class="primary" onClick={() => lockIn(yours)}>Lock in {label(view, yours)}</button></div>
    </div>
  );
}
