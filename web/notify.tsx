// The switch for notifications about a room, and this browser's side of them.
import { useEffect, useState } from 'preact/hooks';
import type { Subscribed } from '../core/protocol.ts';
import { notifyKeyUrl, notifyRooms, rememberNotify, wantsNotify } from './device.ts';

const possible = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const iPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** This browser's address for messages from this server, made if need be. */
async function subscription(): Promise<Subscribed> {
  const r = await fetch(notifyKeyUrl());
  if (!r.ok) throw new Error('This server does not send notifications.');
  const key = Uint8Array.from(atob((await r.text()).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const { pushManager } = await navigator.serviceWorker.ready;
  const old = await pushManager.getSubscription(), oldKey = old?.options.applicationServerKey;
  if (old && oldKey && new Uint8Array(oldKey).every((b, i) => b === key[i])) return old.toJSON() as Subscribed;
  await old?.unsubscribe();
  return (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON() as Subscribed;
}

/** On coming into a room: what the server has may be out of date. */
export async function renewNotify(room: string, tell: (s: Subscribed) => void) {
  if (!wantsNotify(room) || !possible() || Notification.permission !== 'granted') return;
  try { tell(await subscription()); } catch { /* next time */ }
}

export function NotifySwitch({ room, tell }: { room: string; tell(s: Subscribed | null, endpoint?: string): void }) {
  const [on, setOn] = useState(() => wantsNotify(room) && possible() && Notification.permission === 'granted');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => { if (on) setProblem(undefined); }, [on]);
  if (!possible()) {
    return <p class="hint">{iPhone() ? 'To be told when there is a clue, first add this page to your Home Screen: press the Share button, then Add to Home Screen. Then open it from there and join this room again.' : 'This browser can’t show notifications.'}</p>;
  }
  const turn = async (want: boolean) => {
    setBusy(true); setProblem(undefined);
    try {
      if (!want) {
        const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        rememberNotify(room, false); setOn(false); tell(null, s?.endpoint);
        // (With no room left to hear from, the browser needn't be reachable.)
        if (!notifyRooms().length) await s?.unsubscribe();
      } else if (await Notification.requestPermission() === 'granted') {
        tell(await subscription()); rememberNotify(room, true); setOn(true);
      } else setProblem('Notifications from this site are blocked. You can allow them in your browser’s settings for this site.');
    } catch (e) { setProblem(`That didn’t work. ${(e as Error).message}`); }
    setBusy(false);
  };
  return (
    <div>
      <label class="switch"><span>Tell me when there’s a clue</span><input type="checkbox" role="switch" checked={on} disabled={busy} onChange={(e) => turn(e.currentTarget.checked)} /></label>
      <p class="hint">{problem ?? 'When you are away from this room, this device shows a notification if someone gives a clue, or guesses yours.'}</p>
    </div>
  );
}
