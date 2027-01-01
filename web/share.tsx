import { useState } from 'preact/hooks';

export const roomUrl = (room: string) => `${location.origin}${location.pathname}#${room}`;
const canShare = () => !!navigator.share && matchMedia('(pointer: coarse)').matches;

/** Copy a room's link. */
export function CopyLink({ room, children = 'Copy link' }: { room: string; children?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(roomUrl(room)); setCopied(true); setTimeout(() => setCopied(false), 2500); }
    catch { prompt('Copy this link:', roomUrl(room)); }
  };
  return <button type="button" onClick={copy}>{copied ? 'Link copied' : children}</button>;
}

/** Hand out a room's link in one tap: a phone's own share sheet, or the clipboard. */
export function ShareLink({ room }: { room: string }) {
  if (!canShare()) return <CopyLink room={room} />;
  const share = () => navigator.share({ title: 'Griddy Guessy', text: `Play Griddy Guessy with me in ${room}`, url: roomUrl(room) }).catch(() => {});
  return <button type="button" onClick={share}>Share link</button>;
}

/** The link itself, with every way to pass it on. */
export const RoomLink = ({ room }: { room: string }) => (
  <div class="roomLink">
    <output>{roomUrl(room).replace(/^https?:\/\//, '')}</output>
    <div class="line"><CopyLink room={room} />{canShare() && <ShareLink room={room} />}</div>
  </div>
);
