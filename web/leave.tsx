import { useState } from 'preact/hooks';

/** Giving up your place in a room, which going elsewhere does not do. */
export function LeaveForGood({ room, leave }: { room: string; leave(): Promise<void> }) {
  const [state, setState] = useState<'idle' | 'asking' | 'busy' | 'failed'>('idle');
  const go = async () => { setState('busy'); try { await leave(); } catch { setState('failed'); } };
  if (state === 'idle') return <button type="button" class="quiet" aria-label={`Leave ${room} for good`} onClick={() => setState('asking')}>Leave for good</button>;
  return (
    <div class="leaving">
      <p>{state === 'failed' ? 'That didn’t reach the server. Try again in a moment.' : `You give up your square and your place in ${room}, and it comes off your list. Anyone with the link can still join it, including you.`}</p>
      <div class="line"><button type="button" class="primary" disabled={state === 'busy'} onClick={go}>Leave for good</button><button type="button" onClick={() => setState('idle')}>Stay</button></div>
    </div>
  );
}
