import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useGame } from '../contexts/GameContext';
import { getGameByRoomCode, getPlayersForGame } from '../lib/supabase';
import { WalletSetupGate } from '../components/WalletSetupGate';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { Blobs, BackButton } from '../components';

export const JoinGamePage: React.FC = () => {
  const navigate = useNavigate();
  const { code: codeParam } = useParams<{ code?: string }>();
  const { joinGame, requestCardJoin, createTestGame, loading, error, gameState } = useGame();
  const [pending, setPending] = useState(false);
  const { displayName, connected, login, publicKey } = usePrivyWallet();

  // Parse pre-filled code from URL param into 6 individual digits
  const initialDigits = (() => {
    if (!codeParam) return ['', '', '', '', '', ''];
    const raw = codeParam.replace(/[^0-9]/g, '').slice(0, 6);
    const arr = raw.split('');
    while (arr.length < 6) arr.push('');
    return arr;
  })();

  const [digits, setDigits] = useState<string[]>(initialDigits);
  const [nickname, setNickname] = useState('');

  useEffect(() => {
    if (!pending || !publicKey) return;
    const code = `${digits.slice(0, 3).join('')}-${digits.slice(3).join('')}`;
    const id = window.setInterval(() => {
      void (async () => {
        const room = await getGameByRoomCode(code);
        if (!room) return;
        const players = await getPlayersForGame(room.id);
        if (!players.some((p) => p.wallet_address === publicKey.toBase58())) return;
        const ok = await joinGame(code, nickname.trim() || undefined);
        if (ok) navigate('/waiting');
      })();
    }, 1500);
    return () => window.clearInterval(id);
  }, [pending, publicKey, digits, joinGame, navigate, nickname]);

  useEffect(() => {
    if (!gameState || !codeParam) return;
    const digitsOnly = codeParam.replace(/[^0-9]/g, '');
    const roomDigits = gameState.roomCode.replace(/[^0-9]/g, '');
    if (digitsOnly && digitsOnly === roomDigits) {
      if (gameState.gameStatus === 'playing' || gameState.gameStatus === 'voting') navigate('/game', { replace: true });
      else if (gameState.gameStatus === 'waiting') navigate('/waiting', { replace: true });
      else if (gameState.gameStatus === 'gameover') navigate('/gameover', { replace: true });
    }
  }, [gameState, codeParam, navigate]);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Focus first empty digit on mount
  useEffect(() => {
    const firstEmpty = digits.findIndex(d => d === '');
    const idx = firstEmpty === -1 ? 5 : firstEmpty;
    inputRefs.current[idx]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDigitChange = (index: number, value: string) => {
    const digit = value.replace(/[^0-9]/g, '').slice(-1);
    const next = [...digits];
    next[index] = digit;
    setDigits(next);

    // Auto-advance to next input
    if (digit && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/[^0-9]/g, '').slice(0, 6);
    if (!pasted) return;
    const next = [...digits];
    for (let i = 0; i < 6; i++) {
      next[i] = pasted[i] || '';
    }
    setDigits(next);
    const focusIdx = Math.min(pasted.length, 5);
    inputRefs.current[focusIdx]?.focus();
  };

  const allFilled = digits.every(d => d !== '');
  const codeString = `${digits.slice(0, 3).join('')}-${digits.slice(3).join('')}`;

  const handleJoin = async () => {
    if (!allFilled) return;
    // Test mode: 000-000 drops you into a solo test game
    if (codeString === '000-000') {
      createTestGame('classic');
      navigate('/game');
      return;
    }
    // Free rooms still need a wallet identity today (players are keyed by wallet
    // address and the backend has no guest identity). Ask for sign-in up front
    // instead of failing after the fact.
    if (!connected) { login(); return; }
    const room = await getGameByRoomCode(codeString);
    if (room?.card_uid) {
      const ok = await requestCardJoin(codeString, nickname.trim() || undefined);
      if (ok) setPending(true);
      return;
    }
    const ok = await joinGame(codeString, nickname.trim() || undefined);
    if (ok) {
      // joinGame hydrates status; playing rooms resume on the table, not the lobby.
      navigate('/waiting');
    }
  };

  return (
    <WalletSetupGate>
      <div style={{ width: '100%', minHeight: '100dvh', position: 'relative' }}>
        <Blobs palette="join" />

        <div
          className="page page--form fade-in scroll-no-bar"
          style={{ position: 'relative', zIndex: 1, overflowY: 'auto' }}
        >
          {/* header */}
          <div className="top-bar" style={{ flexShrink: 0 }}>
            <BackButton onClick={() => navigate('/')} />
            <div className="top-bar-meta" />
            <span />
          </div>

          {/* main card — centered vertically */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <motion.div
            style={{ width: '100%', padding: '0 4px', textAlign: 'left' }}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 280, damping: 26 }}
          >
            {/* title */}
            <h2 className="display" style={{ fontSize: 28, margin: '0 0 32px', lineHeight: '32px', color: '#fff' }}>
              join <span className="italic-serif" style={{ fontWeight: 400, color: 'var(--azure)' }}>a room</span>
            </h2>
            {pending && (
              <p className="mono" style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 16 }}>
                waiting for the host to approve.
              </p>
            )}

            {/* 6 digit inputs */}
            <div
              role="group"
              aria-label="Room code"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 16 }}
              onPaste={handlePaste}
            >
              {digits.map((d, i) => (
                <React.Fragment key={i}>
                  <input
                    ref={el => { inputRefs.current[i] = el; }}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    aria-label={`Room code digit ${i + 1} of 6`}
                    aria-describedby="room-code-help"
                    maxLength={1}
                    value={d}
                    onChange={e => handleDigitChange(i, e.target.value)}
                    onKeyDown={e => handleKeyDown(i, e)}
                    onFocus={e => { e.currentTarget.style.borderBottomColor = 'var(--azure)'; }}
                    onBlur={e => { e.currentTarget.style.borderBottomColor = 'rgba(255,255,255,0.12)'; }}
                    style={{
                      width: 40,
                      height: 52,
                      borderRadius: 0,
                      background: 'transparent',
                      border: 'none',
                      borderBottom: '2px solid rgba(255,255,255,0.12)',
                      color: '#fff',
                      fontSize: 32,
                      fontFamily: "'JetBrains Mono', monospace",
                      fontWeight: 700,
                      textAlign: 'center',
                      outline: 'none',
                      caretColor: 'var(--azure)',
                      transition: 'all 0.2s',
                      WebkitAppearance: 'none',
                    }}
                  />
                  {/* dot separator after digit 3 */}
                  {i === 2 && (
                    <div style={{ alignSelf: 'center', color: 'var(--ink-faint)', fontSize: 24, fontWeight: 700 }}>·</div>
                  )}
                </React.Fragment>
              ))}
            </div>

            <p id="room-code-help" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', margin: 0 }}>
              Enter or paste the six-digit code shared by your host.
            </p>

            {/* handle field */}
            <div style={{ marginTop: 24, textAlign: 'left' }}>
              <label htmlFor="join-handle" className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)', letterSpacing: '0.14em', textTransform: 'uppercase', display: 'block', marginBottom: 6 }}>
                your handle
              </label>
              <input
                id="join-handle"
                className="input-bare"
                type="text"
                value={nickname}
                onChange={e => setNickname(e.target.value)}
                placeholder={displayName || 'your name'}
                aria-label="Your handle"
                maxLength={18}
              />
            </div>
          </motion.div>
          </div>

          {/* sign-in note: inline and muted, never a red box */}
          {!connected && (
            <p style={{ width: '100%', marginTop: 16, fontSize: 13, lineHeight: '18px', color: 'rgba(255,255,255,0.55)' }}>
              joining needs a quick email sign-in for now, even in free rooms. no wallet setup or money needed.
            </p>
          )}

          {/* error */}
          {error && connected && (
            <motion.div
              role="alert"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              style={{
                width: '100%',
                marginTop: 16,
                color: 'var(--coral)',
                fontSize: 13,
                textAlign: 'left',
              }}
            >
              {error.includes('TypeError') || error.includes('Failed to fetch')
                ? 'connection error — check your internet and try again'
                : error}
            </motion.div>
          )}

          {/* CTA */}
          <div style={{ width: '100%', paddingTop: 20, paddingBottom: 24 }}>
            <motion.button
              className="btn btn-degen"
              onClick={handleJoin}
              disabled={!allFilled || loading}
              whileTap={allFilled && !loading ? { scale: 0.96 } : {}}
              style={{ opacity: !allFilled || loading ? 0.4 : 1, cursor: !allFilled || loading ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
            >
              {loading ? 'joining…' : connected ? 'join room' : 'sign in to join'}
            </motion.button>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', marginTop: 12 }}>
              {!allFilled ? 'Enter all six digits to continue. ' : ''}
              Free play is the default. Joining opens the lobby.
            </p>
          </div>
        </div>
      </div>
    </WalletSetupGate>
  );
};
