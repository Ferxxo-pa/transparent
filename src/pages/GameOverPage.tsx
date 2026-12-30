import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { calculateSplitPayouts } from '../types/game';
import { gameOverHeadline, honestyPercent, resolvedRoundCount } from '../lib/gameDesign';
import { pointsLabel, tiedLeaders } from '../lib/week1';
import { AfterpartyCard } from '../components/AfterpartyCard';
import { CirculationReveal } from '../components/CirculationReveal';
import { Blobs, SolMark, usdEstimate, WalletChip } from '../components';
import { ConfettiBurst } from '../components/StageBits';
import { isStakedRoom } from '../lib/ui';
import { useSolPrice } from '../hooks/useSolPrice';
import { errorMessage } from '../lib/errors';

/* ── helpers ─────────────────────────────────────────────── */
const FLAVOR = [
  'most convincing liar 🤥',
  'silver-tongued devil 😈',
  'poker-faced legend 🃏',
  'ice-cold bluffer 🧊',
  'truth bender 🌀',
];

export const GameOverPage: React.FC = () => {
  const navigate = useNavigate();
  const { gameState, distributeWinnings, distributePredictions, predictions, predictionPot, pollGameState, circulatePowerups, rematchGame } = useGame();
  const [revealDone, setRevealDone] = useState(false);
  const { publicKey } = usePrivyWallet();
  const solPrice = useSolPrice();
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [distributing, setDistributing] = useState(false);
  const [distStatus, setDistStatus] = useState('');
  const [distErr, setDistErr] = useState<string | null>(null);
  const [showPayoutPopup, setShowPayoutPopup] = useState(false);
  const [payoutAmount, setPayoutAmount] = useState(0);

  // Fetch final state on mount
  useEffect(() => { pollGameState(); }, [pollGameState]);
  useEffect(() => {
    if (!gameState || gameState.gameStatus !== 'gameover') return;
    const interval = setInterval(() => { void pollGameState(); }, import.meta.env.VITE_E2E_AUTH === 'true' ? 800 : 3000);
    return () => clearInterval(interval);
  }, [gameState?.gameStatus, pollGameState]);
  useEffect(() => {
    if (gameState?.gameStatus === 'waiting') navigate('/waiting', { replace: true });
  }, [gameState?.gameStatus, navigate]);
  useEffect(() => { void circulatePowerups(); }, [circulatePowerups]);
  useEffect(() => {
    if (!gameState?.powerupState?.settledAt) return;
    const draws = gameState?.powerupState?.draws?.length ?? 0;
    const t = window.setTimeout(() => setRevealDone(true), draws > 1 ? draws * 3000 + 3000 : 3000);
    return () => window.clearTimeout(t);
  }, [gameState?.powerupState?.settledAt, gameState?.powerupState?.draws?.length]);

  // Show payout popup when player receives funds
  useEffect(() => {
    const myPayout = gameState?.myPayout;
    const potDist = gameState?.potDistributed;
    if (potDist && (myPayout ?? 0) > 0 && !showPayoutPopup) {
      setPayoutAmount(myPayout ?? 0);
      setShowPayoutPopup(true);
      setConfirmed(true);
    }
  }, [gameState?.myPayout, gameState?.potDistributed]);

  const isHost = publicKey?.toBase58() === gameState?.hostWallet;
  const scores = gameState?.scores ?? {};
  const isSplitPot = gameState?.payoutMode === 'split-pot';
  const totalRounds = gameState ? resolvedRoundCount(gameState.numQuestions, gameState.players.length) : 0;
  const hostWallet = gameState?.hostWallet ?? '';

  // Calculate split-pot payouts (host excluded — they're the pot holder, not a player)
  const splitPayouts = useMemo(() => {
    if (!isSplitPot || !gameState) return {};
    const playerScores: Record<string, { transparent: number; fake: number; rounds: number }> = {};
    for (const [w, s] of Object.entries(scores)) {
      if (w !== hostWallet) playerScores[w] = s;
    }
    return calculateSplitPayouts(playerScores, gameState.buyInAmount, totalRounds);
  }, [isSplitPot, scores, gameState?.buyInAmount, totalRounds, hostWallet]);

  // Guard AFTER all hooks to avoid rules-of-hooks violation
  if (!gameState) return null;

  const draws = gameState.powerupState?.draws ?? [];
  if (!revealDone && draws.length > 0 && gameState.powerupState?.settledAt) {
    return <CirculationReveal game={gameState} />;
  }
  if (!revealDone && (gameState.powerupState?.plays?.length ?? 0) > 0 && !gameState.powerupState?.settledAt) {
    return (
      <div className="page page--game" style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', padding: 24, gap: 16 }}>
        <p className="display" style={{ fontSize: 28, textAlign: 'center' }}>settlement pending</p>
        <button type="button" className="btn btn-degen" onClick={() => { void circulatePowerups(); }}>retry settlement</button>
      </div>
    );
  }

  const staked = isStakedRoom(gameState.buyInAmount);
  // Staked: exclude host from rankings — host is pot holder, not a player.
  // Free: everyone at the table played, so everyone is ranked.
  const ranked = gameState.players
    .filter(p => !staked || p.id !== hostWallet)
    .map(p => {
      const s = scores[p.id];
      const t = s ? s.transparent + s.fake : 0;
      const honesty = honestyPercent(s) / 100;
      const answered = s ? s.rounds > 0 : false;
      const payout = splitPayouts[p.id] ?? 0;
      const points = s?.points ?? 0;
      return { p, s, honesty, t, answered, payout, points };
    })
    .sort((a, b) => (b.points - a.points) || (b.honesty - a.honesty));

  const tied = !selected && tiedLeaders(ranked.map(({ p, points, honesty }) => ({ id: p.id, points, honesty })));
  const activeWinner = tied ? null : (selected ?? ranked[0]?.p.id ?? null);
  const winnerPlayer = gameState.players.find(p => p.id === activeWinner);
  const myWallet = publicKey?.toBase58() ?? '';

  const shareResult = () => {
    const myScore = scores[myWallet];
    const honesty = myScore && (myScore.transparent + myScore.fake) > 0
      ? Math.round((myScore.transparent / (myScore.transparent + myScore.fake)) * 100)
      : null;

    let text = '';
    if (isSplitPot && gameState.buyInAmount > 0) {
      const myPayout = splitPayouts[myWallet] ?? 0;
      const net = myPayout - gameState.buyInAmount;
      text = net > 0.0001
        ? `Just won ${net.toFixed(3)} SOL on Transparent 💰${honesty !== null ? ` — ${honesty}% transparent rating` : ''}`
        : net < -0.0001
        ? `Lost ${Math.abs(net).toFixed(3)} SOL on Transparent 😅 — couldn't fool anyone`
        : `Broke even on Transparent${honesty !== null ? ` — ${honesty}% transparent` : ''}`;
    } else if (!isSplitPot) {
      const isWinner = activeWinner === myWallet;
      text = isWinner
        ? `Just won ${gameState.currentPot.toFixed(2)} SOL on Transparent 🏆 — they couldn't read me`
        : `Got caught on Transparent 😅${honesty !== null ? ` — only ${honesty}% believed me` : ''}`;
    } else {
      text = honesty !== null
        ? `${honesty}% transparent on Transparent 👀 — can you beat me?`
        : `Just played Transparent — can you stay honest under pressure?`;
    }

    window.open(
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(text + '\n\ntransparent.gg')}`,
      '_blank',
    );
  };

  const distribute = async () => {
    if (!activeWinner) return;
    setDistributing(true);
    setDistErr(null);
    try {
      setDistStatus(isSplitPot ? 'distributing game pot…' : 'sending winnings…');
      await distributeWinnings(activeWinner);
      if (predictions.length > 0) {
        setDistStatus('distributing prediction pot…');
        await distributePredictions(activeWinner).catch(() => {});
      }
      setDistStatus('');
      setConfirmed(true);
    } catch (e) {
      setDistErr(errorMessage(e, 'distribution failed'));
      setDistStatus('');
      setConfirmed(true);
    }
    setDistributing(false);
  };

  const LAMPORTS = 1_000_000_000;
  const correctPredictions = predictions.filter(p => p.predicted_winner_wallet === activeWinner);
  const incorrectPredictions = predictions.filter(p => p.predicted_winner_wallet !== activeWinner);
  const predPotSol = (predictionPot / LAMPORTS).toFixed(3);
  const perWinner = correctPredictions.length > 0 ? (predictionPot / LAMPORTS / correctPredictions.length).toFixed(3) : '0';

  const winnerNet = isSplitPot
    ? (splitPayouts[activeWinner ?? ''] ?? 0) - gameState.buyInAmount
    : gameState.currentPot - gameState.buyInAmount;

  const usdWinner = usdEstimate(Math.abs(winnerNet), 'sol', solPrice);

  return (
    <>
      <Blobs palette="win" />
      <ConfettiBurst active={activeWinner === myWallet} />

      <div className="page page--game fade-in" style={{ position: 'relative', zIndex: 1 }}>
        {/* ── header row ── */}
        <div className="navbar" style={{ marginBottom: 16 }}>
          <span />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {staked && <WalletChip />}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', flex: 1 }}>

          {/* ── result title ── */}
          <motion.div
            style={{ padding: '24px 4px 8px', textAlign: 'left' }}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
          >
            <p className="display" style={{ fontSize: 36, lineHeight: '40px', color: '#fff', marginBottom: 12 }}>
              {tied && !staked ? (
                <span style={{ color: 'var(--acid)' }}>{gameOverHeadline(gameState.questionMode, '', true)}</span>
              ) : (
                <>
                  <span style={{ color: 'var(--acid)' }}>{(winnerPlayer?.name ?? 'nobody').toLowerCase()}</span>
                  {staked
                    ? <> takes {(isSplitPot ? Math.max(winnerNet + gameState.buyInAmount, 0) : gameState.currentPot).toFixed(2)} SOL.</>
                    : <> {gameOverHeadline(gameState.questionMode, winnerPlayer?.name ?? 'nobody').replace(`${(winnerPlayer?.name ?? 'nobody').toLowerCase()} `, '')}</>}
                </>
              )}
            </p>
            <p style={{ fontSize: 16, lineHeight: '24px', color: 'rgba(255,255,255,0.55)' }}>
              {staked
                ? (isSplitPot ? `${gameState.currentPot.toFixed(2)} SOL split by honesty score.` : FLAVOR[Math.abs((winnerPlayer?.name ?? '').charCodeAt(0)) % FLAVOR.length])
                : ''}
            </p>
            {staked && usdWinner && <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', marginTop: 4 }}>≈ {usdWinner}</p>}
          </motion.div>

          <AfterpartyCard onRematch={() => { void rematchGame(); }} />

          {/* ── leaderboard ── */}
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {ranked.map(({ p, s, payout }, i) => {
              const canSelect = isHost && !confirmed && !isSplitPot;
              const netGain = isSplitPot ? payout - gameState.buyInAmount : (p.id === activeWinner ? gameState.currentPot - gameState.buyInAmount : -gameState.buyInAmount);
              const isMe = p.id === myWallet;

              return (
                <motion.div
                  key={p.id}
                  onClick={() => canSelect && setSelected(p.id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    height: 56, padding: '0 12px', borderBottom: '1px solid rgba(255,255,255,0.08)',
                    cursor: canSelect ? 'pointer' : 'default',
                  }}
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.06 }}
                  whileTap={canSelect ? { scale: 0.98 } : {}}
                >
                  <span className="mono" style={{ fontSize: 13, color: i === 0 ? '#ffd166' : i === 1 ? '#d0d5dd' : i === 2 ? '#d08a4c' : 'rgba(255,255,255,0.55)', width: 20, flexShrink: 0 }}>{i + 1}</span>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                    {isMe && <span aria-label="you" style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--pink)' }} />}
                    <span style={{ fontWeight: 700, fontSize: 16, color: p.id === activeWinner ? 'var(--acid)' : '#fff' }}>{(p.name || 'anon').toLowerCase()}</span>
                  </div>
                  <span className="mono" style={{ fontSize: 13, color: staked && netGain >= 0.001 ? 'var(--acid)' : 'rgba(255,255,255,0.55)', whiteSpace: 'nowrap' }}>
                    {staked
                      ? `${netGain >= 0 ? '+' : ''}${netGain.toFixed(3)} SOL`
                      : pointsLabel(s?.points ?? 0)}
                  </span>
                </motion.div>
              );
            })}
          </div>

          {/* ── prediction results ── */}
          {staked && predictions.length > 0 && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }}>
              <p className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: 8 }}>
                predictions · {predPotSol} sol
              </p>
              <div className="glass-flat" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, borderRadius: 16 }}>
                {correctPredictions.length > 0 ? (
                  <>
                    <p className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--acid)' }}>
                      ✅ {correctPredictions.length} correct · ~{perWinner} sol each
                    </p>
                    {correctPredictions.map(p => (
                      <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                        <span style={{ fontWeight: 600 }}>{p.bettor_name}</span>
                        <span style={{ color: 'var(--acid)' }}>+{perWinner}</span>
                      </div>
                    ))}
                  </>
                ) : (
                  <p className="mono" style={{ fontSize: 12, color: 'var(--ink-faint)' }}>nobody predicted the winner 🤷</p>
                )}
                {incorrectPredictions.length > 0 && (
                  <div style={{ borderTop: '1px solid var(--glass-stroke)', paddingTop: 6 }}>
                    {incorrectPredictions.map(p => (
                      <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                        <span style={{ color: 'var(--ink-faint)' }}>{p.bettor_name}</span>
                        <span style={{ color: 'var(--coral)' }}>L</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {distErr && (
            <div className="glass-flat" style={{ padding: '10px 14px', borderRadius: 12, borderColor: 'rgba(255,92,92,0.3)', color: 'var(--coral)', fontSize: 12 }}>
              {distErr}
            </div>
          )}
        </div>

        {/* ── CTAs ── */}
        <div style={{ width: '100%', paddingTop: 14, paddingBottom: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {staked && isHost && !confirmed && (
            <motion.button
              className="btn btn-degen"
              onClick={distribute}
              disabled={distributing || (!isSplitPot && !activeWinner)}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              whileTap={{ scale: 0.96 }}
            >
              {distributing ? (distStatus || 'sending…') : (
                <>
                  claim <SolMark size={18} tone="dark" /> {gameState.currentPot.toFixed(2)}
                  {usdEstimate(gameState.currentPot, 'sol', solPrice) && (
                    <span> ({usdEstimate(gameState.currentPot, 'sol', solPrice)})</span>
                  )}
                  {' '}🤑
                </>
              )}
            </motion.button>
          )}

          {staked && (!confirmed && !isHost) && (
            <button className="btn btn-ghost" onClick={shareResult} style={{ width: '100%', height: 48, borderRadius: 100 }}>
              share
            </button>
          )}
        </div>

        {/* ── payout received popup ── */}
        <AnimatePresence>
          {showPayoutPopup && (
            <motion.div
              className="scrim"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              onClick={() => setShowPayoutPopup(false)}
            >
              <motion.div
                className="glass glass-strong"
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                transition={{ type: 'spring', damping: 20, stiffness: 300 }}
                onClick={e => e.stopPropagation()}
                style={{
                  padding: '36px 32px', textAlign: 'center',
                  maxWidth: 320, width: '90%', borderRadius: 32,
                  animation: 'pop 0.35s ease both',
                }}
              >
                {/* sticker */}
                <span className="sticker sticker-acid" style={{ marginBottom: 18, display: 'inline-block' }}>
                  + profit
                </span>

                {/* huge amount */}
                <div className="money" style={{ fontSize: 64, color: 'var(--acid)', lineHeight: 1, marginBottom: 6, animation: 'glow 2s ease-in-out infinite', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                  <SolMark size={48} tone="ink" />
                  {payoutAmount.toFixed(3)}
                </div>

                <p className="mono" style={{ fontSize: 13, color: 'var(--ink-soft)', marginBottom: 4 }}>
                  ≈ {usdEstimate(payoutAmount, 'sol', solPrice) || '$?.??'} usd
                </p>

                <p className="mono" style={{ fontSize: 12, color: 'var(--ink-faint)' }}>
                  {(() => {
                    const net = payoutAmount - (gameState?.buyInAmount ?? 0);
                    if (net > 0) return `+${net.toFixed(3)} above buy-in 🚀`;
                    if (net === 0) return 'broke even — buy-in returned';
                    return `${net.toFixed(3)} net`;
                  })()}
                </p>

                <motion.button
                  className="btn btn-degen"
                  onClick={() => setShowPayoutPopup(false)}
                  whileTap={{ scale: 0.96 }}
                  style={{ marginTop: 24 }}
                >
                  collect
                </motion.button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
};
