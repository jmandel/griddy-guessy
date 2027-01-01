import { useState } from 'preact/hooks';

export const roomUrl = (room: string) => `${location.origin}${location.pathname}#${room}`;

/** Hand out a room's link: the phone's own share sheet, or the clipboard. */
export function Share({ room, children, class: cls = '' }: { room: string; children: string; class?: string }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const url = roomUrl(room);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: 'Griddy Guessy', text: `Play Griddy Guessy with me in ${room}`, url }); return; }
      catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { prompt('Copy this link:', url); }
  };
  return <button type="button" class={cls} onClick={share}>{copied ? 'Link copied' : children}</button>;
}
