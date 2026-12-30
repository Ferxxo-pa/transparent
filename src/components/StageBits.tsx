import React, { useEffect, useRef, useState } from 'react';
import { PHASE_SECONDS, remainingSeconds } from '../lib/sharedRound';
import { crackFeedback, isMuted, setMuted, tickFeedback, unlockFeedback } from '../utils/feedback';

export const TensionBar: React.FC<{ phase?: string | null; deadline?: string | null; totalSeconds?: number }> = ({ phase, deadline, totalSeconds }) => {
  const total = totalSeconds ?? (phase ? PHASE_SECONDS[phase] : undefined);
  const [left, setLeft] = useState(() => remainingSeconds(deadline, total ?? 0));
  const ticked = useRef<number | null>(null);

  useEffect(() => {
    if (!deadline || !total) return;
    const sync = () => setLeft(remainingSeconds(deadline, total));
    sync();
    const id = window.setInterval(sync, 200);
    return () => window.clearInterval(id);
  }, [deadline, total]);

  useEffect(() => {
    if (left > 0 && left <= 3 && ticked.current !== left) {
      ticked.current = left;
      tickFeedback();
    }
  }, [left]);

  if (!deadline || !total) return null;
  const pct = Math.max(0, Math.min(100, (left / total) * 100));
  const tone = left <= 5 ? 'coral' : left <= 10 ? 'amber' : 'lime';
  return (
    <div className="tension-bar" aria-hidden="true">
      <div className={`tension-fill is-${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
};

export const MuteButton: React.FC = () => {
  const [muted, setMutedState] = useState(() => isMuted());
  return (
    <button
      type="button"
      aria-label={muted ? 'Unmute' : 'Mute'}
      onClick={() => {
        unlockFeedback();
        const next = !muted;
        setMuted(next);
        setMutedState(next);
      }}
      className="mute-btn"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 10v4h3l4 3V7L7 10H4z" />
        {muted ? <path d="M16 9l5 6M21 9l-5 6" /> : <path d="M16 9.5a4 4 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10" />}
      </svg>
    </button>
  );
};

export const SpotlightCard: React.FC<{
  accent: string;
  chip?: React.ReactNode;
  children: React.ReactNode;
}> = ({ accent, chip, children }) => (
  <div className="spotlight-card" style={{ ['--card-accent' as string]: accent }}>
    {chip ? <div className="spotlight-chip">{chip}</div> : null}
    {children}
  </div>
);

export const VoterDots: React.FC<{
  players: { id: string; name?: string }[];
  votedIds: string[];
  label: string;
}> = ({ players, votedIds, label }) => (
  <div className="voter-dots" aria-label={label}>
    {players.map((p) => {
      const on = votedIds.includes(p.id);
      const initial = (p.name || '?').trim().slice(0, 1).toLowerCase();
      return <span key={p.id} className={`voter-dot${on ? ' is-on' : ''}`}>{initial}</span>;
    })}
    <span className="mono voter-count">{label}</span>
  </div>
);

export const ConfettiBurst: React.FC<{ active: boolean }> = ({ active }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!active) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width = canvas.clientWidth;
    const h = canvas.height = canvas.clientHeight;
    const colors = ['#c4ff3c', '#7ad4ff', '#ff8aa8', '#ffd166'];
    const bits = Array.from({ length: 42 }, () => ({
      x: w / 2,
      y: h * 0.35,
      vx: (Math.random() - 0.5) * 8,
      vy: -Math.random() * 7 - 2,
      c: colors[Math.floor(Math.random() * colors.length)]!,
      s: 3 + Math.random() * 3,
    }));
    let frame = 0;
    let raf = 0;
    const draw = () => {
      frame += 1;
      ctx.clearRect(0, 0, w, h);
      for (const bit of bits) {
        bit.x += bit.vx;
        bit.y += bit.vy;
        bit.vy += 0.18;
        ctx.fillStyle = bit.c;
        ctx.fillRect(bit.x, bit.y, bit.s, bit.s);
      }
      if (frame < 48) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  if (!active) return null;
  return <canvas ref={ref} className="confetti" aria-hidden="true" />;
};

export const RoleGlass: React.FC<{ liar: boolean | null }> = ({ liar }) => {
  const [peek, setPeek] = useState(false);
  const release = () => setPeek(false);
  const resolved = liar !== null;
  useEffect(() => {
    window.addEventListener('blur', release);
    return () => window.removeEventListener('blur', release);
  }, []);
  const begin = () => {
    if (!resolved) return;
    setPeek(true);
    unlockFeedback();
    navigator.vibrate?.(10);
  };
  return (
    <button
      type="button"
      className={`role-reveal${peek && resolved ? ' is-peek' : ''}`}
      aria-label="hold to reveal"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        begin();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      }}
    >
      <span className="role-reveal-idle">{resolved ? 'hold to reveal' : 'loading'}</span>
      <span className={`role-reveal-secret${liar ? ' is-liar' : ' is-truth'}`} aria-hidden={!peek || !resolved}>
        {peek && resolved ? (liar ? 'you lie.' : 'truth.') : ''}
      </span>
    </button>
  );
};

export const PromptStage: React.FC<{
  children: React.ReactNode;
  followUp?: string | null;
  crackedAt?: number | null;
}> = ({ children, followUp, crackedAt }) => {
  const [now, setNow] = useState(() => Date.now());
  const sounded = useRef<number | null>(null);
  useEffect(() => {
    if (!crackedAt || !followUp) return;
    if (sounded.current !== crackedAt) {
      sounded.current = crackedAt;
      crackFeedback();
    }
    const id = window.setInterval(() => setNow(Date.now()), 80);
    return () => window.clearInterval(id);
  }, [crackedAt, followUp]);
  const elapsed = crackedAt ? now - crackedAt : 0;
  const active = Boolean(followUp && crackedAt && elapsed < 10_000);
  if (!active) return <div className="prompt-stage">{children}</div>;
  const leaving = elapsed < 320;
  const sharp = elapsed >= 200;
  return (
    <div className={`prompt-stage${leaving ? ' is-leaving' : ''}${sharp ? ' is-sharp' : ''}`} aria-live="polite">
      {elapsed < 140 ? <div className="prompt-original">{children}</div> : null}
      <div className="prompt-deeper">
        <p className="prompt-eyebrow">go deeper.</p>
        <p className="display prompt-follow">{followUp}</p>
      </div>
    </div>
  );
};

export const RoleFlip: React.FC<{ liar: boolean }> = ({ liar }) => {
  const [hidden, setHidden] = useState(false);
  return (
    <button
      type="button"
      className={`role-flip${hidden ? ' is-hidden' : ''}${liar ? ' is-liar' : ' is-truth'}`}
      onClick={() => setHidden((v) => !v)}
    >
      {hidden ? 'hidden · tap' : liar ? 'you lie' : 'truth'}
    </button>
  );
};
