import { SIZES } from '../core/game.ts';

export const SizeMenu = ({ size, choose }: { size: number; choose(size: number): void }) => (
  <label class="size">Grid size
    <select value={size} onChange={(e) => choose(Number(e.currentTarget.value))}>
      {[...SIZES].reverse().map((n) => <option key={n} value={n}>{n} by {n}</option>)}
    </select>
  </label>
);
