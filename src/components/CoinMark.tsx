import React, { useEffect, useRef, useState } from 'react';
import { CURRENCY, formatTokens } from '../lib/week1';

export const CoinMark: React.FC<{ size?: number }> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="10" cy="10" r="9" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.72)" strokeWidth="1.4" />
    <circle cx="10" cy="10" r="6.2" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.38)" strokeWidth="0.7" />
    <path d="M6.2 7.2c1.4-1.6 4.2-2 6.1-.6" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="0.8" strokeLinecap="round" />
    <text
      x="10"
      y="13.2"
      textAnchor="middle"
      fontSize="9"
      fontWeight="800"
      fontFamily="Geist, sans-serif"
      fill="rgba(255,255,255,0.92)"
    >
      t
    </text>
  </svg>
);

export const CoinBalance: React.FC<{ value: number; spend?: number | null }> = ({ value, spend }) => {
  const prev = useRef(value);
  const [bounce, setBounce] = useState(false);
  const [float, setFloat] = useState<number | null>(null);

  useEffect(() => {
    if (value < prev.current) {
      setBounce(true);
      setFloat(prev.current - value);
      const t = window.setTimeout(() => { setBounce(false); setFloat(null); }, 700);
      prev.current = value;
      return () => window.clearTimeout(t);
    }
    prev.current = value;
  }, [value]);

  useEffect(() => {
    if (!spend) return;
    setBounce(true);
    setFloat(spend);
    const t = window.setTimeout(() => { setBounce(false); setFloat(null); }, 700);
    return () => window.clearTimeout(t);
  }, [spend]);

  return (
    <span className={`coin-balance${bounce ? ' is-bounce' : ''}`} aria-label={formatTokens(value)}>
      <CoinMark size={18} />
      <strong className="coin-balance-num">{value}</strong>
      <span className="coin-ticker">{CURRENCY.ticker}</span>
      {float ? <span className="coin-float">-{float}</span> : null}
    </span>
  );
};
