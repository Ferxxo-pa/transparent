import React, { useEffect, useRef, useState } from 'react';
import { PHASE_SECONDS, remainingSeconds } from '../lib/sharedRound';
import { crackFeedback, isMuted, setMuted, tickFeedback, unlockFeedback } from '../utils/feedback';

export const TensionBar: React.FC<{ phase?: string | null; deadline?: string | null }> = ({ phase, deadline }) => {
  const total = phase ? PHASE_SECONDS[phase] : undefined;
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
      {muted ? '🔇' : '🔊'}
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

export const RoleGlass: React.FC<{ liar: boolean }> = ({ liar }) => {
  const [peek, setPeek] = useState(false);
  const release = () => setPeek(false);
  useEffect(() => {
    window.addEventListener('blur', release);
    return () => window.removeEventListener('blur', release);
  }, []);
  return (
    <button
      type="button"
      className={`role-glass${peek ? ' is-peek' : ''}`}
      aria-label="hold to peek"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setPeek(true);
        unlockFeedback();
        navigator.vibrate?.(12);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          setPeek(true);
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      }}
    >
      <span className="role-glass-frost">hold to peek</span>
      <span className={`role-glass-secret${liar ? ' is-liar' : ' is-truth'}`}>
        {liar ? 'you lie' : 'truth'}
      </span>
    </button>
  );
};

export const CrackOverlay: React.FC<{ prompt?: string | null; crackedAt?: number | null }> = ({ prompt, crackedAt }) => {
  const [left, setLeft] = useState(10);
  useEffect(() => {
    if (!crackedAt || !prompt) return;
    crackFeedback();
  }, [crackedAt, prompt]);
  useEffect(() => {
    if (!crackedAt || !prompt) return;
    const sync = () => setLeft(Math.max(0, 10 - Math.floor((Date.now() - crackedAt) / 1000)));
    sync();
    const id = window.setInterval(sync, 250);
    return () => window.clearInterval(id);
  }, [crackedAt, prompt]);
  if (!prompt || !crackedAt || left <= 0) return null;
  return (
    <div className="crack-layer" aria-live="polite">
      <svg className="crack-lines" viewBox="0 0 200 120" aria-hidden="true">
        <path d="M20 10 L70 48 L48 90" />
        <path d="M110 8 L96 52 L140 78" />
        <path d="M160 18 L132 60 L178 104" />
      </svg>
      <p className="italic-serif crack-prompt">{prompt}</p>
      <span className="mono crack-badge">cracked · {left}s</span>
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
