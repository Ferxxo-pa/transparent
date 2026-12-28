import React from 'react';
import { useNavigate } from 'react-router-dom';
import { TransparentLogo } from '../components/TransparentLogo';

export const HomePage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div style={{ width: '100%', height: '100dvh', position: 'relative', overflow: 'hidden' }}>
      <div className="home-aura" aria-hidden="true" />

      <div className="phase-shell home-shell" style={{ position: 'relative', zIndex: 1 }}>
        <div style={{ width: '100%' }}>
          <TransparentLogo />
        </div>
        <div className="phase-body">
          <div className="center-group">
            <h1 className="display home-hero">
              answer<br />
              honestly.
              <em>or get called out.</em>
            </h1>
            <p className="home-support">the room votes.</p>
          </div>
        </div>
        <div className="phase-dock">
          <button className="btn btn-degen" style={{ height: 56, minHeight: 56, padding: '0 24px', borderRadius: 28, width: '100%' }} onClick={() => navigate('/join')}>
            join game
          </button>
          <button className="btn btn-ghost" onClick={() => navigate('/create')} style={{ width: '100%', height: 48, minHeight: 48, padding: '0 24px', borderRadius: 100 }}>
            create game
          </button>
        </div>
      </div>
    </div>
  );
};
