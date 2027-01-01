// The menu: a sheet over the page, and the part of it that is the same in
// every room and on the start page.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { MAX_NAME } from '../core/game.ts';
import { Install } from './install.tsx';

export function Sheet({ title, close, children }: { title: string; close(): void; children: ComponentChildren }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current!.showModal(), []);
  return (
    <dialog ref={dialog} onClose={close} onClick={(e) => { if (e.target === dialog.current) close(); }}>
      <div class="menu">
        <header><h2>{title}</h2><button class="quiet" onClick={close}>Close</button></header>
        {children}
      </div>
    </dialog>
  );
}

/** `name` is null for someone who hasn't said theirs yet. */
export function InEveryRoom({ name, rename }: { name: string | null; rename(name: string): void }) {
  const [draft, setDraft] = useState(name ?? ''), said = draft.trim();
  return <>
    {name !== null && <form onSubmit={(e) => { e.preventDefault(); if (said) rename(said); }}>
      <label>Your name<span class="line"><input value={draft} onInput={(e) => setDraft(e.currentTarget.value)} maxLength={MAX_NAME} /><button disabled={!said || said === name}>Save</button></span></label>
    </form>}
    <Install />
    <details>
      <summary>How to play</summary>
      <p>You hold one secret square of the grid. Give a one-word clue that fits both the row word and the column word. Don’t use the words themselves, or a clue that has already been used in this grid.</p>
      <p>There is one clue on the table at a time, and anyone else can guess it. You can write yours meanwhile. A clue can’t be changed or taken back once it is given. Tap a square to vote for it, and everyone sees your name there. Talk it over. Tap it again to take your vote away. When the table agrees, anyone who has voted can press the button to lock their square in for everyone. Each clue gets one guess, and a wrong one loses that square.</p>
      <p>Someone else may hold the same square as you. Whoever gives a clue first takes it. Anyone else who had it gets a new square, and sits that clue out because they know the answer.</p>
      <p>You get a new square as soon as your clue is guessed. There are no turns: anyone can give the next clue. People can come and go at any time, and the game ends when every square has had its guess.</p>
    </details>
  </>;
}
