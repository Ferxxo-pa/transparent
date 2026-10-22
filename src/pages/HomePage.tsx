import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Blobs } from '../components';

/* ── HomePage: wordmark, one headline, one primary action ─── */

export const HomePage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div style={{ width: '100%', minHeight: '100dvh', position: 'relative' }}>
      <Blobs palette="home" />

      <div
        className="page page--home scroll-no-bar"
        style={{ position: 'relative', zIndex: 1, overflowY: 'auto', padding: '0 24px' }}
      >
        {/* Wordmark */}
        <div style={{ width: '100%', paddingTop: 16, flexShrink: 0 }}>
          <span style={{ fontWeight: 800, letterSpacing: '-0.02em', fontSize: 17, color: '#fff' }}>
            transparent
          </span>
        </div>

        {/* Headline */}
        <div style={{ width: '100%', marginTop: 'auto' }}>
          <h1 className="display" style={{ fontSize: 40, lineHeight: '44px', margin: 0, color: '#fff' }}>
            answer honestly.<br />
            <span className="italic-serif" style={{ color: 'var(--pink)', fontWeight: 400 }}>
              or get called out.
            </span>
          </h1>
          <p style={{ fontSize: 16, lineHeight: '24px', color: 'rgba(255,255,255,0.55)', margin: '16px 0 0' }}>
            one hot seat. one question. the room votes transparent or fake.
          </p>
        </div>

        {/* CTAs */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginTop: 48, paddingBottom: 32, width: '100%' }}>
          <button
            className="btn btn-degen"
            style={{ height: 56, borderRadius: 28, width: '100%' }}
            onClick={() => navigate('/join')}
          >
            join a game →
          </button>
          <button
            onClick={() => navigate('/create')}
            style={{ marginTop: 16, background: 'none', border: 'none', color: '#fff', fontSize: 16, cursor: 'pointer', fontFamily: 'inherit', padding: 8 }}
          >
            create a game
          </button>
        </div>
      </div>
    </div>
  );
};
