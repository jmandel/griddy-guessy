// Putting the game on a Home Screen (or a Dock), in whatever way this browser
// has. Most can do it from a button. Apple's only do it from their own menus,
// and there the app starts with none of the browser's storage, so the address
// it is added with says who you are and which rooms are yours (see device.ts).
import { useEffect, useReducer, useState } from 'preact/hooks';
import { carried, decline, declined, installed, onIPhone } from './device.ts';

interface Offer extends Event { prompt(): Promise<unknown> }
let offer: Offer | null = null;
const listeners = new Set<() => void>();
const offered = (o: Offer | null) => { offer = o; for (const f of listeners) f(); };
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offered(e as Offer); });
addEventListener('appinstalled', () => offered(null));

const onMac = () => navigator.vendor.startsWith('Apple') && !onIPhone() && Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1]) >= 17;
const onFirefoxPhone = () => /Android.*Firefox/.test(navigator.userAgent);

/** A way to add the game, or nothing where there is none or it is done. */
function useInstall() {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { listeners.add(redraw as () => void); return () => { listeners.delete(redraw as () => void); }; }, []);
  if (installed()) return null;
  const phone = matchMedia('(pointer: coarse)').matches;
  if (offer) return <button type="button" onClick={() => { const o = offer!; offered(null); void o.prompt(); }}>{phone ? 'Add to Home Screen' : 'Install as an app'}</button>;
  if (!onIPhone() && !onMac() && !onFirefoxPhone()) return null;
  // (Loaded afresh, so that the address it is added with is this one.)
  return <button type="button" onClick={() => { location.hash = carried(); location.reload(); }}>{onMac() ? 'Add to Dock' : 'Add to Home Screen'}</button>;
}

export const Install = () => useInstall();

/** The same, where people will see it, until they say no. */
export function InstallOffer() {
  const [no, setNo] = useState(declined);
  const button = useInstall();
  if (no || !button) return null;
  return (
    <div class="offer">
      <p><b>Keep Griddy Guessy as an app.</b> It opens from its own icon, straight to your rooms, and it can tell you when there is a clue.</p>
      <div class="line">{button}<button type="button" class="quiet" onClick={() => { decline(); setNo(true); }}>No thanks</button></div>
    </div>
  );
}

/** What to press, for browsers with no button for it. */
export function HowToInstall() {
  // Whoever opens this address, it is their own rooms that go along.
  useEffect(() => { history.replaceState(null, '', carried()); }, []);
  return (
    <main class="welcome">
      <h1>{onMac() ? 'Add to your Dock' : 'Add to your Home Screen'}</h1>
      {onMac() ? <ol><li>Open Safari’s <b>File</b> menu and choose <b>Add to Dock</b>.</li><li>Press <b>Add</b>.</li></ol>
        : onFirefoxPhone() ? <ol><li>Open Firefox’s menu.</li><li>Press <b>Add to Home screen</b>. It may be under <b>More</b>.</li></ol>
        : <ol>
          <li>Press the Share button <ShareIcon />. If you don’t see it, press the three dots next to the address first.</li>
          <li>Scroll down and press <b>Add to Home Screen</b>.</li>
          <li>Press <b>Add</b>.</li>
        </ol>}
      <p>Your name, your rooms and your place in each of them come with it.</p>
      <p><a class="strong" href="#">Back to your rooms</a></p>
    </main>
  );
}

const ShareIcon = () => <svg class="shareIcon" viewBox="0 0 20 24" role="img" aria-label="(a square with an arrow pointing up)"><path d="M6 9H3v13h14V9h-3M10 15V2M6 6l4-4 4 4" /></svg>;
