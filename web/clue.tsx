// The clue on the table: what everyone is looking at and talking about, so it
// is the headline of the page, for whoever gave it too.
import { label, type Square, type View } from '../core/game.ts';
import { useFit } from './board.tsx';

interface Props {
  view: View;
  lockIn(square: Square): void;
  fillIn(): void;
}

export function ClueOnTable({ view, lockIn, fillIn }: Props) {
  const { clue } = view;
  if (!clue) return null;
  const votes = clue.picks.filter((p) => !p.you).map((p) => `${p.name} votes ${label(view, p.square)}.`).join(' ');
  return (
    <section key={clue.mine ? 'mine' : clue.id} class="clue">
      <h2><small>{clue.mine ? `Your clue for ${label(view, clue.square!)}` : `${clue.name}’s clue`}</small><Word key={clue.word} text={clue.word} /></h2>
      {votes && <p>{votes}</p>}
      {clue.awaited.length ? <NobodyHere names={clue.awaited} square={label(view, clue.square!)} fillIn={fillIn} />
        : clue.mine ? !clue.picks.length && <p>Someone else has to guess it.</p>
        : clue.youKnew ? <p>You had {label(view, clue.square!)} too, so the others guess this one.</p>
        : <Guessing view={view} lockIn={lockIn} />}
    </section>
  );
}

export function Word({ text }: { text: string }) {
  const { stretch, width } = useFit(text, 78);
  return <b style={{ fontStretch: `${stretch}%`, '--w': width.toFixed(3) }}>{text}</b>;
}

/** Only people who are away could guess it. (So whoever sees this knows the answer.) */
function NobodyHere({ names, square, fillIn }: { names: string[]; square: string; fillIn(): void }) {
  const who = names.length > 3 ? 'someone who is away' : names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];
  return (
    <div class="voted">
      <p>Everyone here had {square}, so nobody here can guess it. You can wait for {who} to come back, or fill it in now.</p>
      <div class="line"><button onClick={fillIn}>Fill it in</button></div>
    </div>
  );
}

function Guessing({ view, lockIn }: Omit<Props, 'fillIn'>) {
  const yours = view.clue!.picks.find((p) => p.you)?.square;
  if (yours === undefined) return <p>Tap a square to vote for it.</p>;
  return (
    <div class="voted">
      <p>Everyone sees your vote. Tap {label(view, yours)} again to take it away. Each clue gets one guess.</p>
      <div class="line"><button class="primary" onClick={() => lockIn(yours)}>Lock in {label(view, yours)}</button></div>
    </div>
  );
}
