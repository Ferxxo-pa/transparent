import React from 'react';
import type { Player, PlayerScore } from '../types/game';

export const PillChip: React.FC<{ children: React.ReactNode; tone?: 'gold' | 'acid' | 'muted' | 'pink' }> = ({
  children,
  tone = 'muted',
}) => {
  const color = tone === 'gold' ? '#FFD600' : tone === 'acid' ? 'var(--acid)' : tone === 'pink' ? 'var(--pink)' : 'rgba(255,255,255,0.72)';
  const border = tone === 'acid' ? 'rgba(196,255,60,0.35)' : 'rgba(255,255,255,0.12)';
  return (
    <span
      className="mono"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: 28,
        padding: '0 10px',
        borderRadius: 999,
        border: `1px solid ${border}`,
        background: 'rgba(255,255,255,0.05)',
        color,
        fontSize: 11,
        letterSpacing: '0.04em',
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
};

export const StandingsCard: React.FC<{
  players: Player[];
  scores?: Record<string, PlayerScore>;
  deltas?: Record<string, number>;
  myWallet?: string;
  title?: string;
}> = ({ players, scores, deltas, myWallet, title = 'standings' }) => (
  <div className="glass" style={{ width: '100%', padding: '14px 16px', borderRadius: 22 }}>
    <p className="mono" style={{ fontSize: 10, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 8 }}>
      {title}
    </p>
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {players.map((p, i) => {
        const points = scores?.[p.id]?.points ?? 0;
        const delta = deltas?.[p.id];
        return (
          <div
            key={p.id}
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr auto auto',
              alignItems: 'center',
              gap: 12,
              minHeight: 44,
              padding: '0 2px',
              borderBottom: i === players.length - 1 ? 'none' : '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              {p.id === myWallet && <span aria-label="you" style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--pink)', flexShrink: 0 }} />}
              <span style={{ fontSize: 15, fontWeight: 600, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {(p.name || `p${i + 1}`).toLowerCase()}
              </span>
            </div>
            <span className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.7)', fontVariantNumeric: 'tabular-nums' }}>
              {points} pts
            </span>
            {deltas ? (
              <span
                className="mono"
                style={{
                  minWidth: 32,
                  textAlign: 'right',
                  fontSize: 12,
                  fontWeight: 700,
                  color: (delta ?? 0) > 0 ? '#5BE584' : 'rgba(255,255,255,0.35)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                +{delta ?? 0}
              </span>
            ) : <span />}
          </div>
        );
      })}
    </div>
  </div>
);

export const ActionDock: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [armed, setArmed] = React.useState(false);
  React.useEffect(() => {
    const id = window.setTimeout(() => setArmed(true), 400);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div
      style={{
        width: '100%',
        marginTop: 'auto',
        paddingTop: 12,
        paddingBottom: 8,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        pointerEvents: armed ? 'auto' : 'none',
      }}
    >
      {children}
    </div>
  );
};

export const SecondaryButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({ children, style, ...props }) => (
  <button
    type="button"
    className="btn btn-ghost"
    style={{ width: '100%', height: 48, borderRadius: 100, fontSize: 15, ...style }}
    {...props}
  >
    {children}
  </button>
);
