import { useState } from 'preact/hooks';
import type { View } from '../core/game.ts';
import { picture } from './picture.ts';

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

/** Hand out a room's link in one tap: a phone's own share sheet, with a
 *  picture of the board if the room is open, or the clipboard. */
export function ShareLink({ room, view }: { room: string; view?: View }) {
  if (!canShare()) return <CopyLink room={room} />;
  const share = async () => {
    const url = roomUrl(room), clue = view?.clue;
    const text = clue ? `${clue.mine ? 'My' : `${clue.name}’s`} clue is “${clue.word}”. Where does it go?` : `Play Griddy Guessy with me in ${room}.`;
    const image = view && await picture(view, room, bare(url)).catch(() => null);
    const files = image ? [new File([image], `${room}.png`, { type: 'image/png' })] : [];
    // (Many apps drop a link that comes beside a picture, but keep the text.)
    const both = { files, text: `${text} ${url}` };
    await navigator.share(files.length && navigator.canShare?.(both) ? both : { title: 'Griddy Guessy', text, url }).catch(() => {});
  };
  return <button type="button" onClick={share}>{view ? 'Share' : 'Share link'}</button>;
}
const bare = (url: string) => url.replace(/^https?:\/\//, '');

/** The link itself, with every way to pass it on. */
export const RoomLink = ({ room, view }: { room: string; view?: View }) => (
  <div class="roomLink">
    <output>{bare(roomUrl(room)).split(/(?<=\/)/).map((part) => <>{part}<wbr /></>)}</output>
    <div class="line"><CopyLink room={room} />{canShare() && <ShareLink room={room} view={view} />}</div>
  </div>
);
