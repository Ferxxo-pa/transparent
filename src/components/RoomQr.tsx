import React from 'react';
import { qrMatrix } from '../lib/qr';

/** Quiet local QR. Renders nothing if the link is too long to encode. */
export const RoomQr: React.FC<{ value: string }> = ({ value }) => {
  let cells: boolean[][] | null = null;
  try {
    cells = qrMatrix(value);
  } catch {
    cells = null;
  }
  if (!cells) return null;
  const n = cells.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
      <svg
        width={88}
        height={88}
        viewBox={`-2 -2 ${n + 4} ${n + 4}`}
        role="img"
        aria-label="qr code for the invite link"
        style={{ background: '#F4F0EA', borderRadius: 12 }}
      >
        <rect x={-2} y={-2} width={n + 4} height={n + 4} fill="#F4F0EA" />
        {cells.map((row, y) => row.map((on, x) => (
          on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0A0810" /> : null
        )))}
      </svg>
      <p style={{ fontSize: 13, color: 'var(--ink-soft)' }}>or let them scan this</p>
    </div>
  );
};
