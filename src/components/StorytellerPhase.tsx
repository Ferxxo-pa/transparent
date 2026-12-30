import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { remainingSeconds } from '../lib/sharedRound';
import { StandingsCard } from './GameChrome';
import { PromptStage } from './StageBits';
interface Props {
  phase: 'storyteller-prep' | 'storyteller-telling' | 'storyteller-voting' | 'storyteller-reveal';
  prompt: string;
  isHotSeat: boolean;
  isHost: boolean;
  playerName: string;
  storytellerChoice: 'truth' | 'fake' | null;
  votes: Record<string, 'transparent' | 'fake'>;
  voteCount: number;
  voterCount: number;
  myVote?: 'transparent' | 'fake';
  buyInAmount: number;
  stakeVotes?: Record<string, { vote: 'transparent' | 'fake'; stake: number }>;
  onChoose: (choice: 'truth' | 'fake') => void;
  onVote: (vote: 'transparent' | 'fake') => void;
  onStakeVote: (vote: 'transparent' | 'fake', stake: number) => void;
  onAdvance: () => void;
  phaseDeadlineAt?: string | null;
  spice?: 'mild' | 'spicy';
  scoreDeltas?: Record<string, number>;
  onLockVotes?: () => void;
  canLock?: boolean;
  players?: { id: string; name?: string }[];
  scores?: Record<string, { points?: number }>;
  myWallet?: string;
  crackPrompt?: string | null;
  crackedAt?: number | null;
}

const STORYTELLER_TIME_LIMIT = 60; // seconds

/** highlight a middle phrase in pink italic-serif */
const renderPrompt = (text: string) => {
  const words = text.split(' ');
  if (words.length <= 4) return <span className="italic-serif" style={{ color: 'var(--pink)' }}>{text.toLowerCase()}</span>;
  const mid = Math.floor(words.length / 2);
  const start = Math.max(mid - 1, 0);
  const end = Math.min(mid + 2, words.length);
  return (
    <>
      {words.slice(0, start).join(' ').toLowerCase()}{' '}
      <span className="italic-serif" style={{ color: 'var(--pink)' }}>{words.slice(start, end).join(' ').toLowerCase()}</span>
      {' '}{words.slice(end).join(' ').toLowerCase()}
    </>
  );
};

/** Circular countdown timer */
const CountdownRing = ({ seconds, total }: { seconds: number; total: number }) => {
  const pct = seconds / total;
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - pct);
  const isLow = seconds <= 10;
  const color = isLow ? '#FF5C5C' : 'var(--acid)';

  return (
    <div style={{ position: 'relative', width: 80, height: 80, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg width={80} height={80} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={40} cy={40} r={radius} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={4} />
        <circle
          cx={40} cy={40} r={radius} fill="none"
          stroke={color}
          strokeWidth={4}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 1s linear, stroke 0.3s' }}
        />
      </svg>
      <span className="money" style={{
        position: 'absolute', fontSize: 22, color,
        animation: isLow ? 'pulse 1s ease infinite' : 'none',
      }}>
        {seconds}
      </span>
    </div>
  );
};

export const StorytellerPhase: React.FC<Props> = ({
  phase, prompt, isHotSeat, playerName, storytellerChoice,
  votes, voteCount, voterCount, myVote, buyInAmount, stakeVotes,
  onAdvance, phaseDeadlineAt, scoreDeltas, players = [], scores, myWallet, crackPrompt, crackedAt,
}) => {
  const [doneTelling, setDoneTelling] = useState(false);
  const [stakeAmount, setStakeAmount] = useState(buyInAmount > 0 ? buyInAmount * 0.25 : 0);

  // Timer state
  const [timeLeft, setTimeLeft] = useState(STORYTELLER_TIME_LIMIT);
  const [totalTime, setTotalTime] = useState(STORYTELLER_TIME_LIMIT);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasAutoAdvanced = useRef(false);

  // Drive the countdown from the shared DB deadline so every device matches.
  useEffect(() => {
    if (phase === 'storyteller-telling' && !doneTelling) {
      hasAutoAdvanced.current = false;
      const sync = () => setTimeLeft(remainingSeconds(phaseDeadlineAt, STORYTELLER_TIME_LIMIT));
      sync();
      timerRef.current = setInterval(sync, 250);
      return () => { if (timerRef.current) clearInterval(timerRef.current); };
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [phase, doneTelling, phaseDeadlineAt]);

  // Auto-advance when timer hits 0
  useEffect(() => {
    if (timeLeft === 0 && phase === 'storyteller-telling' && !doneTelling && !hasAutoAdvanced.current) {
      hasAutoAdvanced.current = true;
      setDoneTelling(true);
      onAdvance();
    }
  }, [timeLeft, phase, doneTelling, onAdvance]);

  // Reset timer when phase changes away from telling
  useEffect(() => {
    if (phase !== 'storyteller-telling') {
      setTimeLeft(STORYTELLER_TIME_LIMIT);
      setTotalTime(STORYTELLER_TIME_LIMIT);
      setDoneTelling(false);
      hasAutoAdvanced.current = false;
    }
  }, [phase]);

  // ── PREP PHASE: Hot-seat player sees prompt, chooses truth/fake ──
  if (phase === 'storyteller-prep') {
    if (isHotSeat) {
      return (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', alignItems: 'center', textAlign: 'center' }}
        >
          <p className="mono" style={{ fontSize: 12, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--pink)', margin: 0 }}>your turn</p>
          <p className="display" style={{ fontSize: 32, lineHeight: '38px', margin: 0 }}>
            {renderPrompt(prompt)}
          </p>
          {phaseDeadlineAt && (
            <p className="mono" style={{ fontSize: 14, color: 'var(--acid)', fontVariantNumeric: 'tabular-nums' }}>
              {remainingSeconds(phaseDeadlineAt, 20)}s
            </p>
          )}
        </motion.div>
      );
    }

    // Other players wait
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        style={{ textAlign: 'center', padding: 40 }}
      >
        <p className="display" style={{ fontSize: 18, marginBottom: 8 }}>{playerName.toLowerCase()}</p>
        <div className="loading-dots" style={{ marginTop: 20 }}>
          <span>•</span><span>•</span><span>•</span>
        </div>
      </motion.div>
    );
  }

  // ── TELLING PHASE: Hot-seat tells the story with countdown timer ──
  if (phase === 'storyteller-telling') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', alignItems: 'center', textAlign: 'center' }}
      >
        {/* Timer */}
        <CountdownRing seconds={timeLeft} total={totalTime} />

        <PromptStage followUp={crackPrompt} crackedAt={crackedAt}>
          <p className="display" style={{ fontSize: 30, lineHeight: '36px', margin: '24px 0 0', textAlign: 'center' }}>
            {renderPrompt(prompt)}
          </p>
        </PromptStage>

        {isHotSeat && storytellerChoice && (
          <span className="chip" style={{
            background: storytellerChoice === 'truth' ? 'rgba(77,168,255,0.12)' : 'rgba(255,138,42,0.12)',
            color: storytellerChoice === 'truth' ? 'var(--azure)' : 'var(--tangerine)',
            borderColor: storytellerChoice === 'truth' ? 'rgba(77,168,255,0.3)' : 'rgba(255,138,42,0.3)',
          }}>
            {storytellerChoice === 'truth' ? 'truth' : 'bluff'}
          </span>
        )}

      </motion.div>
    );
  }

  // ── VOTING PHASE: Everyone except hot-seat votes ──
  if (phase === 'storyteller-voting') {
    return (
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', alignItems: 'center', textAlign: 'center' }}
      >
        <p className="display" style={{ fontSize: 20 }}>{playerName.toLowerCase()}</p>

        {isHotSeat ? (
          <div className="glass glass-strong" style={{ padding: 24, borderRadius: 28, width: '100%' }}>
            <p style={{ color: 'var(--ink-soft)', fontSize: 14 }}>
              voting
            </p>
            <div style={{ marginTop: 14 }}>
              <p className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)', textTransform: 'uppercase', marginBottom: 6 }}>
                {voteCount}/{voterCount} voted
              </p>
              <div className="progress" style={{ boxShadow: '0 0 12px var(--acid-glow)' }}>
                <div className="progress-bar" style={{ width: `${(voteCount / Math.max(voterCount, 1)) * 100}%` }} />
              </div>
            </div>
          </div>
        ) : myVote ? (
          <div className="glass glass-strong" style={{ padding: 24, borderRadius: 28, width: '100%' }}>
            <p style={{ fontSize: 16, fontWeight: 600 }}>
              you voted: {myVote === 'transparent' ? 'truth' : 'bluff'}
            </p>
            <p className="mono" style={{ color: 'var(--ink-faint)', fontSize: 10, marginTop: 8, textTransform: 'uppercase' }}>
              {voteCount}/{voterCount} voted
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
            {/* Stake slider */}
            {buyInAmount > 0 && (
              <div className="glass" style={{ padding: '14px 16px', borderRadius: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span className="mono" style={{ fontSize: 9, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-faint)' }}>
                    your stake
                  </span>
                  <span className="money" style={{ fontSize: 16, color: 'var(--acid)' }}>
                    {stakeAmount.toFixed(3)} SOL
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={buyInAmount}
                  step={buyInAmount * 0.05}
                  value={stakeAmount}
                  onChange={e => setStakeAmount(parseFloat(e.target.value))}
                  style={{ width: '100%', accentColor: 'var(--acid)' }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
                  <span className="mono" style={{ fontSize: 9, color: 'var(--ink-faint)' }}>0</span>
                  <span className="mono" style={{ fontSize: 9, color: 'var(--ink-faint)' }}>{buyInAmount} SOL</span>
                </div>
              </div>
            )}
          </div>
        )}
      </motion.div>
    );
  }

  // ── REVEAL PHASE: Show if it was truth or fake ──
  if (phase === 'storyteller-reveal') {
    const isTruth = storytellerChoice === 'truth';
    const correctVoters = Object.entries(votes).filter(([, v]) => {
      if (isTruth) return v === 'transparent';
      return v === 'fake';
    }).length;
    const totalVoters = Object.keys(votes).length;

    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', alignItems: 'center', textAlign: 'center' }}
      >
        <motion.div
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1, rotate: [0, -8, 8, 0] }}
          transition={{ type: 'spring', stiffness: 280, damping: 16 }}
          style={{ fontSize: 56 }}
        >
          {isTruth ? '😇' : '🤥'}
        </motion.div>

        <p className="display" style={{ fontSize: 32, lineHeight: '38px', color: isTruth ? 'var(--azure)' : 'var(--tangerine)' }}>
          {isTruth ? 'truth!' : 'bluff!'}
        </p>

        <p style={{ color: 'var(--ink-soft)', fontSize: 14 }}>
          {totalVoters === 0 ? 'no votes' : `${correctVoters}/${totalVoters} right`}
        </p>
        <p className="mono" style={{ fontSize: 14, color: 'rgba(255,255,255,0.78)' }}>
          {Object.values(votes).filter(v => v === 'transparent').length} truth · {Object.values(votes).filter(v => v === 'fake').length} bluff
        </p>
        {players.length > 0 && (
          <StandingsCard
            players={players.map((p) => ({ id: p.id, name: p.name || 'player', balance: 0 }))}
            scores={Object.fromEntries(players.map((p) => [p.id, { transparent: 0, fake: 0, rounds: 0, points: scores?.[p.id]?.points ?? 0 }]))}
            deltas={scoreDeltas}
            myWallet={myWallet}
          />
        )}

        {/* Stake results */}
        {buyInAmount > 0 && stakeVotes && Object.keys(stakeVotes).length > 0 && (
          <div className="glass" style={{ padding: '12px 16px', borderRadius: 16, width: '100%' }}>
            <p className="mono" style={{ fontSize: 9, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 8 }}>
              stake results
            </p>
            {Object.entries(stakeVotes).map(([wallet, { vote, stake }]) => {
              const correct = (isTruth && vote === 'transparent') || (!isTruth && vote === 'fake');
              return (
                <div key={wallet} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0' }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
                    {wallet.slice(0, 4)}...{wallet.slice(-4)}
                  </span>
                  <span className="mono" style={{ fontSize: 11, fontWeight: 700, color: correct ? '#5BE584' : '#FF5C5C' }}>
                    {correct ? '+' : '-'}{stake.toFixed(3)} SOL
                  </span>
                </div>
              );
            })}
          </div>
        )}

      </motion.div>
    );
  }

  return null;
};
