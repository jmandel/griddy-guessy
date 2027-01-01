// Picking up a new version of the page. The service worker keeps nothing of
// the page, so loading it again is always enough. But an app on a Home Screen
// can stay open for weeks without ever loading, so it has to look.
const mine = document.querySelector<HTMLMetaElement>('meta[name=build]')?.content;
const EVERY = 60_000, AGAIN = 10 * 60_000;
let checkedAt = Date.now();

/** Something a reload would lose. */
const busy = () => !!document.querySelector('dialog[open]') || !!document.querySelector<HTMLInputElement>('.mine input')?.value;

/** Only when someone comes back to the page: never while they are looking. */
async function check() {
  if (!mine || document.visibilityState !== 'visible' || Date.now() - checkedAt < EVERY) return;
  checkedAt = Date.now();
  void navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
  try {
    const r = await fetch('build.txt', { cache: 'no-store' }), latest = (await r.text()).trim();
    if (!r.ok || !/^[0-9a-f]{16}$/.test(latest) || latest === mine || busy()) return;
    // (The new page itself may take a few minutes to be everywhere.)
    const [tried, at] = (sessionStorage.getItem('griddy:update') ?? '').split(' ');
    if (tried === latest && Date.now() - Number(at) < AGAIN) return;
    sessionStorage.setItem('griddy:update', `${latest} ${Date.now()}`);
    location.reload();
  } catch { /* next time */ }
}
export function keepUpToDate() {
  // ('none': the browser asks the site for the worker itself, not its own copy.)
  void navigator.serviceWorker?.register('worker.js', { updateViaCache: 'none' }).catch(() => {});
  document.addEventListener('visibilitychange', check);
  addEventListener('pageshow', check);
}
