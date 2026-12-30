import React from 'react';
import { useNavigate } from 'react-router-dom';
import { TransparentLogo } from '../components/TransparentLogo';
import { cardKeyDevEnabled } from '../lib/cardRoom';

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const dev = cardKeyDevEnabled();

  const testTap = async () => {
    try {
      const res = await fetch('http://127.0.0.1:54321/e2e/mint-sun', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (res.ok) {
        const tap = await res.json() as { picc: string; cmac: string };
        navigate(`/c?picc=${tap.picc}&cmac=${tap.cmac}`);
        return;
      }
    } catch {
      /* preview without the mock reader */
    }
    navigate('/c?dev=1');
  };

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      <div className="home-aura" aria-hidden="true" />
      <div className="phase-shell home-shell" style={{ position: 'relative', zIndex: 1 }}>
        <div className="home-top">
          <TransparentLogo />
        </div>
        <div className="phase-body">
          <div className="center-group">
            <h1 className="display home-hero home-hero-tap">
              Tap your card to play
            </h1>
          </div>
        </div>
        <div className="phase-dock">
          <button type="button" className="btn btn-ghost" style={{ width: '100%', height: 48, borderRadius: 100 }} onClick={() => navigate('/join')}>
            Enter room code
          </button>
          {dev && (
            <button type="button" className="btn btn-ghost" style={{ width: '100%', height: 48, borderRadius: 100 }} onClick={() => { void testTap(); }}>
              test tap
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
