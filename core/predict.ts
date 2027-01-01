// What a player's screen will show once the server has their move. The page
// shows this at once, and the server's own view replaces it a moment later.
// Only what follows from the view itself is predicted: never a result.
import { MAX_WORD, tidy, whyNotClue, type View } from './game.ts';
import type { ToServer } from './protocol.ts';

export function predict(view: View, m: ToServer): View {
  if (m.type === 'pick') {
    const clue = view.clues.find((c) => c.id === m.clue);
    const own = view.me.square ?? view.clues.find((c) => c.mine)?.square;
    if (!clue || clue.mine || clue.youKnew || m.square === own || view.solved.some((s) => s.square === m.square)) return view;
    const before = clue.picks.findIndex((p) => p.you), picks = clue.picks.filter((p) => !p.you);
    if (m.square !== null) picks.splice(before < 0 ? picks.length : before, 0, { name: view.me.name, you: true, square: m.square });
    return { ...view, clues: view.clues.map((c) => (c === clue ? { ...c, picks } : c)) };
  }
  if (m.type === 'clue') {
    const given = view.clues.find((c) => c.mine), word = tidy(m.word, MAX_WORD);
    if (m.square !== (given?.square ?? view.me.square) || whyNotClue(view, m.square, word) || given?.word === word) return view;
    if (given) return { ...view, clues: view.clues.map((c) => (c === given ? { ...c, word, was: c.word, picks: [] } : c)) };
    return {
      ...view,
      me: { ...view.me, square: null },
      players: view.players.map((p) => (p.you ? { ...p, doing: 'clue' } : p)),
      // (The id is the server's to give; nobody guesses their own clue.)
      clues: [...view.clues, { id: -1, name: view.me.name, word, was: null, mine: true, youKnew: false, knew: [], square: m.square, picks: [] }],
    };
  }
  return view;
}
