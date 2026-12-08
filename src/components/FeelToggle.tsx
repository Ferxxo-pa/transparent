import React, { useState } from 'react';
import { feelEnabled, setFeelEnabled } from '../lib/feel';

/** Small chip. Sound and haptics stay off until this is tapped. */
export const FeelToggle: React.FC = () => {
  const [on, setOn] = useState(feelEnabled);

  return (
    <button
      type="button"
      className="btn-quiet"
      aria-pressed={on}
      onClick={() => {
        const next = !on;
        setFeelEnabled(next);
        setOn(next);
      }}
    >
      {on ? 'sound is on' : 'sound is off'}
    </button>
  );
};
