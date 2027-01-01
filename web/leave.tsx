import { useState } from 'preact/hooks';

/** Giving up your place in a room, which going elsewhere does not do. */
export function LeaveForGood({ room, leave }: { room: string; leave(): void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" class="quiet" aria-label={`Leave ${room} for good`} onClick={() => setAsking(true)}>Leave for good</button>;
  return (
    <div class="leaving">
      <p>You give up your square and your place in {room}, and it comes off your list. Anyone with the link can still join it, including you.</p>
      <div class="line"><button type="button" class="primary" onClick={leave}>Leave for good</button><button type="button" onClick={() => setAsking(false)}>Stay</button></div>
    </div>
  );
}
