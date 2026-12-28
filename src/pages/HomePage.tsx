import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Blobs } from '../components';
import { RefractedT, TransparentLogo } from '../components/TransparentLogo';

/* ── HomePage: wordmark, one headline, one primary action ─── */

export const HomePage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div style={{ width: '100%', height: '100dvh', position: 'relative', overflow: 'hidden' }}>
      <Blobs palette="home" />

      <div className="phase-shell home-shell" style={{ position: 'relative', zIndex: 1 }}>
        <div style={{ width: '100%' }}>
          <TransparentLogo />
        </div>
        <div className="phase-body">
          <div className="center-group">
            <div className="nfc-hero" aria-hidden="true">
              <span className="nfc-streak" />
              <RefractedT size={58} snap />
              <span className="nfc-stamp">SERIES 01 · NFC</span>
            </div>
            <h1 className="display" style={{ fontSize: 36, lineHeight: '40px', margin: 0, color: '#fff' }}>
              answer honestly.<br />
              <span className="italic-serif" style={{ color: 'var(--pink)', fontWeight: 400 }}>
                or get called out.
              </span>
            </h1>
            <p style={{ fontSize: 16, lineHeight: '24px', color: 'rgba(255,255,255,0.78)', margin: '12px 0 0' }}>
              the room votes.
            </p>
          </div>
        </div>
        <div className="phase-dock">
          <button className="btn btn-degen" style={{ height: 52, minHeight: 52, padding: '0 24px', borderRadius: 28, width: '100%' }} onClick={() => navigate('/join')}>
            join game
          </button>
          <button className="btn btn-ghost" onClick={() => navigate('/create')} style={{ width: '100%', height: 44, minHeight: 44, padding: '0 24px', borderRadius: 100 }}>
            create game
          </button>
        </div>
      </div>
    </div>
  );
};
