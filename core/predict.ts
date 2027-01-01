// What a player's screen will show once the server has their move. The page
// shows this at once, and the server's own view replaces it a moment later.
// Only what follows from the view itself is predicted: never a result.
import { MAX_WORD, tidy, whyNotClue, type View } from './game.ts';
import type { ToServer } from './protocol.ts';

export function predict(view: View, m: ToServer): View {
  const { clue } = view;
  if (m.type === 'pick') {
    if (clue?.id !== m.clue || clue.mine || clue.youKnew || m.square === view.me.square || view.solved.some((s) => s.square === m.square)) return view;
    const before = clue.picks.findIndex((p) => p.you), picks = clue.picks.filter((p) => !p.you);
    if (m.square !== null) picks.splice(before < 0 ? picks.length : before, 0, { name: view.me.name, you: true, square: m.square });
    return { ...view, clue: { ...clue, picks } };
  }
  if (m.type === 'clue') {
    const word = tidy(m.word, MAX_WORD), square = clue?.mine ? clue.square : clue ? null : view.me.square;
    if (square === null || m.square !== square || whyNotClue(view, [...view.solved, ...view.missed], square, word) || clue?.word === word) return view;
    if (clue) return { ...view, clue: { ...clue, word, was: clue.word, picks: [] } };
    return {
      ...view,
      me: { ...view.me, square: null },
      players: view.players.map((p) => (p.you ? { ...p, doing: 'clue' } : p)),
      // (The id is the server's to give; nobody guesses their own clue.)
      clue: { id: -1, name: view.me.name, word, was: null, mine: true, youKnew: false, knew: [], square, picks: [] },
    };
  }
  return view;
}
