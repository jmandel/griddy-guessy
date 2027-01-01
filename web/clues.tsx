// The clues on the table: what everyone is looking at and talking about, so
// they are the largest thing on the page after the grid, for whoever gave
// them too.
import { label, type Square, type View } from '../core/game.ts';
import { useFit } from './board.tsx';

type Clue = View['clues'][number];

interface Props {
  view: View;
  /** The clue this player is guessing, if they have picked one. */
  chosen: Clue | null;
  choose(id: number | null): void;
  lockIn(clue: Clue, square: Square): void;
  change(): void;
}

export function Clues(p: Props) {
  // Those to guess first, then the ones this player can only watch.
  const order = (c: Clue) => (c.mine ? 2 : c.youKnew ? 1 : 0);
  const clues = p.view.clues.toSorted((a, b) => order(a) - order(b));
  if (!clues.length) return null;
  const many = clues.length > 2, toGuess = clues.filter((c) => order(c) === 0).length;
  return (
    <div>
      {many && toGuess > 1 && !p.chosen && <p class="hint">Tap a clue to guess it.</p>}
      <ul class={`clues ${many ? 'many' : clues.length === 2 ? 'two' : 'one'}`}>{clues.map((c) => <Card key={c.mine ? 'mine' : c.id} clue={c} many={many} toGuess={toGuess} {...p} />)}</ul>
    </div>
  );
}

function Card({ view, clue, many, toGuess, chosen, choose, lockIn, change }: Props & { clue: Clue; many: boolean; toGuess: number }) {
  const active = chosen === clue;
  const face = <><small>{clue.mine ? `Your clue for ${label(view, clue.square!)}` : `${clue.name}’s clue`}</small><Word key={clue.word} text={clue.word} /></>;
  return (
    <li class={`${active ? 'chosen' : ''} ${clue.mine ? 'own' : clue.youKnew ? 'knew' : ''}`}>
      {clue.mine || clue.youKnew ? <div class="face">{face}</div>
        : <button class="face" aria-pressed={active} onClick={() => { choose(active ? null : clue.id); if (!active) scrollTo({ top: 0, behavior: 'smooth' }); }}>{face}</button>}
      <Votes view={view} clue={clue} />
      {clue.mine ? <p>{!clue.picks.length && 'Someone else has to guess it. '}<button class="quiet" onClick={change}>Change it</button></p>
        : clue.youKnew ? <p>You had {label(view, clue.square!)} too, so the others guess this one.</p>
        : <Guessing {...{ view, clue, many, toGuess, active, choose, lockIn }} />}
    </li>
  );
}

function Word({ text }: { text: string }) {
  const { stretch, width } = useFit(text, 78);
  return <b style={{ fontStretch: `${stretch}%`, '--w': width.toFixed(3) }}>{text}</b>;
}

function Votes({ view, clue }: { view: View; clue: Clue }) {
  const facts = [
    ...(clue.was ? [`Changed from “${clue.was}”.`] : []),
    ...(clue.knew.length ? [`${clue.knew.join(' and ')} had the same square.`] : []),
    ...clue.picks.filter((p) => !p.you).map((p) => `${p.name} votes ${label(view, p.square)}.`),
  ];
  return facts.length ? <p>{facts.join(' ')}</p> : null;
}

function Guessing({ view, clue, many, toGuess, active, choose, lockIn }: Pick<Props, 'view' | 'choose' | 'lockIn'> & { clue: Clue; many: boolean; toGuess: number; active: boolean }) {
  const yours = clue.picks.find((p) => p.you);
  if (!active) {
    const hint = yours ? `You voted ${label(view, yours.square)}.` : toGuess === 1 ? 'Tap a square to vote for it.' : many ? null : 'Tap this clue to guess it.';
    return hint && <p>{hint}</p>;
  }
  return (
    <div class="guessingClue">
      <p>{yours ? `Everyone sees your vote. Tap ${label(view, yours.square)} again to lock it in as the one guess.` : 'Tap a square to vote for it.'}</p>
      <div class="line">
        {yours && <button class="primary" onClick={() => lockIn(clue, yours.square)}>Lock in {label(view, yours.square)}</button>}
        <button class="quiet" onClick={() => choose(null)}>Not now</button>
      </div>
    </div>
  );
}
