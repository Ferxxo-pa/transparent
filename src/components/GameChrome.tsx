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
}> = ({ players, scores, deltas, myWallet, title = 'standings' }) => {
  const [showAll, setShowAll] = React.useState(false);
  return (
  <div className="glass" style={{ width: '100%', padding: '14px 16px', borderRadius: 22, textAlign: 'left' }}>
    <p className="mono" style={{ fontSize: 10, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 8 }}>
      {title}
    </p>
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {(() => {
        const ranked = [...players].sort((a, b) => (scores?.[b.id]?.points ?? 0) - (scores?.[a.id]?.points ?? 0));
        const visible = ranked.length > 4 && !showAll
          ? [...ranked.slice(0, 3), ...ranked.filter((p) => p.id === myWallet && !ranked.slice(0, 3).some((top) => top.id === p.id))]
          : ranked;
        return visible;
      })().map((p, i, list) => {
        const points = scores?.[p.id]?.points ?? 0;
        const delta = deltas?.[p.id] ?? 0;
        return (
          <div
            key={p.id}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
              minHeight: 44,
              padding: '0 2px',
              borderBottom: i === list.length - 1 ? 'none' : '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <span style={{ fontSize: 15, fontWeight: 600, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'left' }}>
              {i === 0 ? '♛ ' : ''}{(p.name || `p${i + 1}`).toLowerCase()}{p.id === myWallet ? ' · you' : ''}
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <span className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.7)', fontVariantNumeric: 'tabular-nums' }}>
                {points} pts
              </span>
              {deltas && (
                <span
                  className={`mono${delta > 0 ? ' delta-pop' : ''}`}
                  style={{
                    minWidth: 32,
                    textAlign: 'center',
                    fontSize: 12,
                    fontWeight: 700,
                    color: delta > 0 ? '#5BE584' : 'rgba(255,255,255,0.45)',
                    background: delta > 0 ? 'rgba(91,229,132,0.12)' : 'rgba(255,255,255,0.06)',
                    borderRadius: 999,
                    padding: '2px 8px',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  +{delta}
                </span>
              )}
            </span>
          </div>
        );
      })}
      {players.length > 4 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mono" style={{ marginTop: 8, background: 'none', border: 'none', color: 'rgba(255,255,255,0.78)', cursor: 'pointer', textAlign: 'left', padding: 0 }}>
          {showAll ? 'show less' : `all ${players.length} players`}
        </button>
      )}
    </div>
  </div>
  );
};

export const ScoresDrawer: React.FC<{
  open: boolean;
  onClose: () => void;
  players: Player[];
  scores?: Record<string, PlayerScore>;
  myWallet?: string;
}> = ({ open, onClose, players, scores, myWallet }) => {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-label="Scores"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', padding: 16 }}
    >
      <div onClick={(event) => event.stopPropagation()} style={{ width: '100%', maxWidth: 420, background: '#121212', borderRadius: 24, padding: 8 }}>
        <StandingsCard players={players} scores={scores} myWallet={myWallet} />
        <button type="button" className="btn btn-ghost" onClick={onClose} style={{ width: '100%', marginTop: 10, height: 44, borderRadius: 100 }}>
          close
        </button>
      </div>
    </div>
  );
};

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
        paddingTop: 0,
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
