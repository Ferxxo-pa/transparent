import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TransparentLogo } from '../components/TransparentLogo';
import { usePrivyWallet } from '../contexts/PrivyContext';

function shortHandle(name: string): string {
  const value = name.trim();
  if (!value || value === 'Anon') return 'account';
  if (value.length <= 12) return value.toLowerCase();
  return `${value.slice(0, 4)}…${value.slice(-3)}`.toLowerCase();
}

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const { connected, login, logout, displayName } = usePrivyWallet();
  const [menuOpen, setMenuOpen] = useState(false);

  const openLogin = () => {
    try {
      login();
    } catch {
      /* Privy is unavailable in mock or offline play */
    }
  };

  return (
    <div style={{ width: '100%', height: '100dvh', position: 'relative', overflow: 'hidden' }}>
      <div className="home-aura" aria-hidden="true" />

      <div className="phase-shell home-shell" style={{ position: 'relative', zIndex: 1 }}>
        <div className="home-top">
          <TransparentLogo />
          {connected ? (
            <div className="home-account">
              <button
                type="button"
                className="home-login"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((open) => !open)}
              >
                <span className="home-login-dot" aria-hidden="true" />
                {shortHandle(displayName)}
              </button>
              {menuOpen && (
                <button
                  type="button"
                  className="home-logout"
                  onClick={() => {
                    setMenuOpen(false);
                    void logout();
                  }}
                >
                  log out
                </button>
              )}
            </div>
          ) : (
            <button type="button" className="home-login" onClick={openLogin}>
              log in
            </button>
          )}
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
