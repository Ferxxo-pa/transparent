import React, { useEffect, useCallback, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { QuestionSubmitPhase } from '../components/QuestionSubmitPhase';
import { QuestionVotePhase } from '../components/QuestionVotePhase';
import { HostQuestionPicker } from '../components/HostQuestionPicker';
import { PlayerQuestionVote } from '../components/PlayerQuestionVote';
import { RaisePot } from '../components/RaisePot';
import { QUESTIONS } from '../types/game';
import { LABELS, playCue } from '../lib/playCue';
import { ANSWER_SECONDS, REVEAL_MS, secondsLeft } from '../lib/night';
import { blip, prefersReducedMotion } from '../lib/feel';
import { FeelToggle } from '../components/FeelToggle';
import { StorytellerPhase } from '../components/StorytellerPhase';
import { Blobs, BackButton, Avatar, SolMark, WalletChip } from '../components';

export const GamePlayPage: React.FC = () => {
  const navigate = useNavigate();
  const { gameState, castVote, advanceHotTakePhase, forceAdvanceRound, endGameNow, pollGameState, hostPickQuestion, sendQuestionsToVote, storytellerChoose, storytellerAdvance, skipQuestion, castStakeVote, testAutoVote, submitQuestion, voteForQuestion, resetGame, leaveGame, tableNote } = useGame();
  const { publicKey } = usePrivyWallet();

  const isTestMode = gameState?.roomCode === '000-000';
  const myWallet = isTestMode ? 'test-host' : (publicKey?.toBase58() ?? '');
  const isHost   = myWallet === (gameState as any)?.hostWallet;
  const isHotSeat = myWallet === gameState?.currentPlayerInHotSeat;
  // Demo seats the host as a player. They should answer and vote, not only watch the host console.
  const seated = !!gameState?.players.some(p => p.id === myWallet);
  const hostConsole = isHost && !seated;
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [autoAdvanced, setAutoAdvanced] = useState<number | null>(null);
  const [showRaise, setShowRaise] = useState(false);
  const roundStamp = `${gameState?.currentRound ?? 0}:${gameState?.currentPlayerInHotSeat ?? ''}`;
  const roundStart = useRef({ key: '', at: Date.now() });
  if (roundStart.current.key !== roundStamp) roundStart.current = { key: roundStamp, at: Date.now() };
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [roundStamp]);
  const timeLeft = secondsLeft(roundStart.current.at, now, ANSWER_SECONDS);

  useEffect(() => {
    if (gameState?.gameStatus === 'gameover') navigate('/gameover');
    if (gameState?.gameStatus === 'waiting' && gameState.gameId) navigate('/waiting');
  }, [gameState?.gameStatus, gameState?.gameId, navigate]);

  // Poll every 3s as Realtime fallback
  useEffect(() => {
    if (!gameState || gameState.gameStatus !== 'playing') return;
    const interval = setInterval(() => { pollGameState(); }, 3000);
    return () => clearInterval(interval);
  }, [gameState?.gameStatus, pollGameState]);

  // Auto-demo: simulate the full game flow in test mode
  useEffect(() => {
    if (!gameState || gameState.roomCode !== '000-000' || gameState.gameStatus !== 'playing') return;
    const phase = gameState.gamePhase;

    // Classic: auto-vote after question appears
    if (phase === 'answering' && gameState.voteCount === 0) {
      const t = setTimeout(() => { testAutoVote(); }, 2500);
      return () => clearTimeout(t);
    }
    // Storyteller prep: auto-choose truth after a beat
    if (phase === 'storyteller-prep') {
      const t = setTimeout(() => { storytellerChoose('truth'); }, 2000);
      return () => clearTimeout(t);
    }
    // Storyteller telling: auto-advance after 5s (don't wait full 60s for demo)
    if (phase === 'storyteller-telling') {
      const t = setTimeout(() => { storytellerAdvance(); }, 5000);
      return () => clearTimeout(t);
    }
    // Storyteller voting: auto-vote
    if (phase === 'storyteller-voting' && gameState.voteCount === 0) {
      const t = setTimeout(() => { testAutoVote(); }, 2000);
      return () => clearTimeout(t);
    }
    // Storyteller reveal: auto-advance to next round
    if (phase === 'storyteller-reveal') {
      const t = setTimeout(() => { storytellerAdvance(); }, 3000);
      return () => clearTimeout(t);
    }
    // Exposer: auto-submit fake questions, then advance through phases
    if (phase === 'submitting-questions') {
      const subs = gameState.submittedQuestions ?? [];
      if (subs.length === 0) {
        // Auto-submit demo questions with staggered timing for unique IDs
        const demoQs = ['What\'s the wildest lie you\'ve told?', 'Have you ever cheated on a test?', 'What\'s your biggest regret?'];
        const t = setTimeout(() => {
          demoQs.forEach((q, i) => {
            setTimeout(() => submitQuestion(q), i * 200);
          });
          // Advance to voting after all questions submitted
          setTimeout(() => { advanceHotTakePhase(); }, demoQs.length * 200 + 600);
        }, 1500);
        return () => clearTimeout(t);
      } else {
        const t = setTimeout(() => { advanceHotTakePhase(); }, 2000);
        return () => clearTimeout(t);
      }
    }
    if (phase === 'voting-question') {
      const subs = gameState.submittedQuestions ?? [];
      if (subs.length > 0) {
        // Auto-vote for the first question to give it a winner
        const t = setTimeout(() => {
          voteForQuestion(subs[0].id);
          setTimeout(() => { advanceHotTakePhase(); }, 1000);
        }, 1500);
        return () => clearTimeout(t);
      } else {
        const t = setTimeout(() => { advanceHotTakePhase(); }, 2000);
        return () => clearTimeout(t);
      }
    }
    if (phase === 'voting-honesty' && gameState.voteCount === 0) {
      const t = setTimeout(() => { testAutoVote(); }, 2000);
      return () => clearTimeout(t);
    }
  }, [gameState?.gamePhase, gameState?.currentRound, gameState?.voteCount, gameState?.submittedQuestions?.length, testAutoVote, storytellerChoose, storytellerAdvance, advanceHotTakePhase, submitQuestion, voteForQuestion]);

  const closeKey = (() => {
    if (!gameState || !isHost || gameState.gameStatus !== 'playing') return '';
    const phase = gameState.gamePhase;
    const voting = phase === 'answering' || phase === 'voting-honesty' || phase === 'storyteller-voting';
    const needed = Math.max(gameState.players.filter(p => p.id !== gameState.currentPlayerInHotSeat).length, 1);
    const locked = timeLeft === 0 || gameState.voteCount >= needed;
    return voting && locked ? String(gameState.currentRound ?? 0) : '';
  })();

  const phaseRef = useRef(gameState?.gamePhase);
  phaseRef.current = gameState?.gamePhase;

  // Hold the round long enough to show the votes, then move on.
  useEffect(() => {
    if (!closeKey) return;
    const currentRound = Number(closeKey);
    if (autoAdvanced === currentRound) return;
    const t = setTimeout(() => {
      setAutoAdvanced(currentRound);
      blip('reveal');
      const phase = phaseRef.current;
      if (phase === 'storyteller-voting') storytellerAdvance();
      else if (phase === 'voting-honesty') advanceHotTakePhase();
      else forceAdvanceRound();
    }, REVEAL_MS);
    return () => clearTimeout(t);
  }, [closeKey, autoAdvanced, forceAdvanceRound, storytellerAdvance, advanceHotTakePhase]);

  const advance = useCallback(() => {
    if (isHost) advanceHotTakePhase();
  }, [advanceHotTakePhase, isHost]);

  if (!gameState) return null;

  if (gameState.gameStatus === 'cancelled') {
    return (
      <div className="page page--game has-dock fade-in" style={{ position: 'relative', zIndex: 1 }}>
        <div className="page-scroll" style={{ justifyContent: 'center', textAlign: 'center', gap: 12 }}>
          <h2 className="display" style={{ fontSize: 28 }}>the host closed the room</h2>
          <p style={{ color: 'var(--ink-soft)', fontSize: 15 }}>head home and start a new one.</p>
        </div>
        <div className="action-dock">
          <button className="btn btn-degen" type="button" onClick={() => { resetGame(); navigate('/'); }}>back home</button>
        </div>
      </div>
    );
  }

  const player     = gameState.players.find(p => p.id === gameState.currentPlayerInHotSeat);
  const hasVoted   = !!gameState.votes[myWallet];
  const isExposer  = gameState.questionMode === 'exposer' || (gameState.questionMode === 'free-for-all' && gameState.currentRoundMode === 'exposer');
  const phase      = gameState.gamePhase;
  const round      = (gameState.currentRound ?? 0) + 1;
  const total      = gameState.numQuestions > 0 ? gameState.numQuestions : gameState.players.length;
  const votesIn    = gameState.voteCount;
  const voterCount = Math.max(gameState.players.filter(p => p.id !== gameState.currentPlayerInHotSeat).length, 1);
  const myVote     = gameState.votes[myWallet];

  // blob palette changes when vote is cast
  const blobPalette = myVote === 'transparent' ? 'truth' : myVote === 'fake' ? 'bluff' : 'vote';

  // ── Top bar ────────────────────────────────────────────────
  const TopBar = () => (
    <div style={{ width: '100%', paddingTop: 16, marginBottom: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
      <BackButton onClick={async () => { await leaveGame(); navigate('/'); }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="chip" style={{ fontSize: 11, background: 'rgba(255,214,0,0.12)', color: '#FFD600', borderColor: 'rgba(255,214,0,0.3)' }}>round {round} of {total}</span>
        {gameState.questionMode === 'free-for-all' && gameState.currentRoundMode && (
          <span className="chip" style={{ fontSize: 10, background: 'rgba(255,138,42,0.12)', color: 'var(--tangerine)', borderColor: 'rgba(255,138,42,0.3)' }}>
            {gameState.currentRoundMode}
          </span>
        )}
        <WalletChip />
      </div>
    </div>
  );

  // ── Subject card ────────────────────────────────────────────
  const SubjectCard = () => (
    <div style={{
      width: '100%', display: 'flex', alignItems: 'center', gap: 14,
      padding: '14px 18px',
    }}>
      <Avatar emoji="🔥" color="var(--pink)" size={44} />
      <div style={{ flex: 1 }}>
        <p className="mono" style={{ fontSize: 9, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 2 }}>
          subject · round {round}
        </p>
        <p className="display" style={{ fontSize: 20, lineHeight: 1, color: 'var(--ink)' }}>
          {(player?.name ?? 'unknown').toLowerCase()}
          {isHotSeat && (player?.name ?? '').toLowerCase() !== 'you' && (
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-faint)', marginLeft: 8 }}>(you)</span>
          )}
        </p>
      </div>
    </div>
  );

  // ── Question card ──────────────────────────────────────────
  const QuestionCard = ({ question, answer }: { question: string; answer?: string }) => {
    // highlight a phrase in pink italic-serif
    const renderQuestion = (text: string) => {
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

    return (
      <motion.div
        className="glass glass-strong"
        style={{ padding: 26, borderRadius: 28, textAlign: 'center', width: '100%' }}
        key={question}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      >
        <p className="mono" style={{ fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 14 }}>the question</p>
        <p className="display" style={{ fontSize: 26, lineHeight: 1.1, fontWeight: 800 }}>
          {renderQuestion(question)}
        </p>
        {answer && (
          <>
            <div style={{ width: '100%', borderTop: '1px solid rgba(255,255,255,0.08)', margin: '20px 0' }} />
            <p className="mono" style={{ fontSize: 10, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 10 }}>their answer</p>
            <p className="italic-serif" style={{ fontSize: 22, color: 'var(--ink)', lineHeight: 1.3 }}>{answer.toLowerCase()}</p>
          </>
        )}
      </motion.div>
    );
  };

  // ── Pot + Raise row ────────────────────────────────────────
  const PotRow = () => (
    <div style={{ display: 'flex', gap: 8, width: '100%', alignItems: 'stretch' }}>
      <div className="glass-flat" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '10px 14px' }}>
        <SolMark size={13} tone="ink" />
        <span className="money" style={{ fontSize: 22, color: 'var(--acid)' }}>{(gameState.currentPot || 0).toFixed(2)}</span>
      </div>
      <button
        className="glass-flat mono"
        onClick={() => setShowRaise(true)}
        style={{
          padding: '10px 16px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6,
          color: 'var(--tangerine)', fontWeight: 700, fontSize: 11, border: '1px solid rgba(255,138,42,0.4)',
          background: 'rgba(255,138,42,0.12)', borderRadius: 16, letterSpacing: '0.1em', textTransform: 'uppercase' as const,
        }}
      >
        raise +
      </button>
    </div>
  );

  // ── Vote buttons ───────────────────────────────────────────
  const VoteButtons = () => hasVoted ? (
    <div className="turn-cue" style={{ textAlign: 'center' }}>
      <p className="display" style={{ fontSize: 20 }}>{LABELS.waitingOthers}</p>
      <p style={{ color: 'var(--ink-soft)', fontSize: 14, marginTop: 6 }}>
        you voted {myVote === 'fake' ? 'bluff' : 'truth'}. {votesIn} of {voterCount} in.
      </p>
      <div className="progress" style={{ marginTop: 14 }}>
        <div className="progress-bar" style={{ width: `${(votesIn / Math.max(voterCount, 1)) * 100}%` }} />
      </div>
    </div>
  ) : (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
      <div className="vote-wrap">
        <motion.button
          className={`vote-btn is-truth ${myVote === 'transparent' ? 'selected' : ''}`}
          onClick={() => { blip('vote'); castVote('transparent'); }}
          disabled={hasVoted || timeLeft === 0}
          whileTap={{ scale: 0.93 }}
          animate={myVote === 'transparent' ? { animation: 'voteThump 0.3s ease' } : {}}
          style={myVote === 'transparent' ? { flex: 1.15 } : {}}
        >
          <span style={{ fontSize: 28 }}>😇</span>
          <span style={{ fontSize: 15, fontWeight: 800 }}>{LABELS.truth}</span>
        </motion.button>
        <motion.button
          className={`vote-btn is-bluff ${myVote === 'fake' ? 'selected' : ''}`}
          onClick={() => { blip('vote'); castVote('fake'); }}
          disabled={hasVoted || timeLeft === 0}
          whileTap={{ scale: 0.93 }}
          animate={myVote === 'fake' ? { animation: 'voteThump 0.3s ease' } : {}}
          style={myVote === 'fake' ? { flex: 1.15 } : {}}
        >
          <span style={{ fontSize: 28 }}>🤥</span>
          <span style={{ fontSize: 15, fontWeight: 800 }}>{LABELS.bluff}</span>
        </motion.button>
      </div>

      {/* Vote progress */}
    </div>
  );

  // ── Hot seat waiting view ──────────────────────────────────
  const isClassicMode = gameState.questionMode === 'classic' || (gameState.questionMode === 'free-for-all' && gameState.currentRoundMode === 'classic');
  const subMode = gameState.classicSubMode ?? 'all-or-nothing';

  const HotSeatWaiting = () => (
    <div className="glass glass-strong" style={{ textAlign: 'center', padding: '22px 18px', borderRadius: 28, width: '100%' }}>
      <p style={{ fontSize: 15, color: 'var(--ink-soft)', lineHeight: 1.4 }}>
        {votesIn} of {voterCount} have voted
      </p>
      <div className="progress" style={{ marginTop: 12, boxShadow: '0 0 12px var(--acid-glow)' }}>
        <div className="progress-bar" style={{ width: `${(votesIn / Math.max(voterCount, 1)) * 100}%` }} />
      </div>
    </div>
  );

  // ── Scores ─────────────────────────────────────────────────
  const Scores = () => {
    const scores = gameState.scores ?? {};
    if (!Object.keys(scores).length) return null;
    return (
      <div style={{ marginTop: 4 }}>
        <p className="label" style={{ marginBottom: 8 }}>scores</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {gameState.players.map((p, i) => {
            const s = scores[p.id];
            const t = s ? s.transparent + s.fake : 0;
            const pct = t > 0 ? Math.round((s.transparent / t) * 100) : null;
            return (
              <div key={p.id} className="glass-flat" style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '10px 14px',
                borderColor: p.id === gameState.currentPlayerInHotSeat ? 'var(--glass-stroke-hi)' : undefined,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {p.id === gameState.currentPlayerInHotSeat && <span style={{ fontSize: 11 }}>🔥</span>}
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{(p.name || `p${i+1}`).toLowerCase()}</span>
                  {p.id === myWallet && <span className="mono" style={{ fontSize: 9, color: 'var(--ink-faint)', padding: '1px 5px', background: 'var(--glass-bg)', borderRadius: 4 }}>you</span>}
                </div>
                <div className="mono" style={{ display: 'flex', gap: 8, fontSize: 11, color: 'var(--ink-faint)' }}>
                  {s ? <><span style={{ color: 'var(--acid)' }}>✓{s.transparent}</span><span>✗{s.fake}</span>{pct !== null && <span>{pct}%</span>}</> : <span>—</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // ── Storyteller Mode (pure or free-for-all round) ────────────
  const isStorytellerRound = phase && phase.startsWith('storyteller-');
  if (isStorytellerRound) {
    return (
      <div className="page page--game fade-in scroll-no-bar" style={{ padding: '0 20px', display: 'flex', flexDirection: 'column', alignItems: 'center', minHeight: '100dvh', overflowY: 'auto', position: 'relative' }}>
        <Blobs palette="story" />
        <div style={{ position: 'relative', zIndex: 1, width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', flex: 1 }}>
          <TopBar />
          <div style={{ flex: 1, width: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <StorytellerPhase
              phase={phase as any}
              prompt={gameState.storytellerPrompt || gameState.currentQuestion || ''}
              isHotSeat={isHotSeat}
              isHost={isHost}
              playerName={player?.name ?? 'Unknown'}
              storytellerChoice={gameState.storytellerChoice ?? null}
              votes={gameState.votes}
              voteCount={votesIn}
              voterCount={voterCount}
              myVote={myVote}
              buyInAmount={gameState.buyInAmount}
              stakeVotes={gameState.stakeVotes}
              onChoose={storytellerChoose}
              onVote={castVote}
              onStakeVote={castStakeVote}
              onAdvance={storytellerAdvance}
            />
          </div>
          <Scores />
        </div>
      </div>
    );
  }

  // ── Host Picking Question ───────────────────────────────────
  if (phase === 'host-picking') {
    const questionPool =
      QUESTIONS;

    return (
      <div className="page page--game fade-in">
        <Blobs palette="vote" />
        <TopBar />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>
          <SubjectCard />
          {isHost ? (
            <HostQuestionPicker
              questions={questionPool}
              usedIndices={gameState.usedQuestionIndices || []}
              hotSeatPlayerName={player?.name || 'Unknown'}
              onPick={(question, index) => hostPickQuestion(question, index)}
              onSendToVote={(qs, indices) => sendQuestionsToVote(qs, indices)}
            />
          ) : (
            <div className="glass glass-strong" style={{ textAlign: 'center', padding: '28px 18px', borderRadius: 28 }}>
              <div style={{ fontSize: 36, marginBottom: 10 }}>🎯</div>
              <p className="display" style={{ fontSize: 17 }}>host is picking a question</p>
              <p style={{ color: 'var(--ink-soft)', fontSize: 13, marginTop: 6 }}>
                for {(player?.name || 'the hot seat').toLowerCase()}…
              </p>
            </div>
          )}
          <Scores />
        </div>
      </div>
    );
  }

  // ── Player Voting on Questions ──────────────────────────────
  if (phase === 'player-voting') {
    const options = gameState.questionOptions || [];
    const handleVoteEnd = () => {
      const picks = gameState.questionPickVotes || {};
      const counts = options.map((_, idx) =>
        Object.values(picks).filter(v => v === idx).length
      );
      const winIdx = counts.length > 0 ? counts.indexOf(Math.max(...counts)) : 0;
      const winQ = options[winIdx] || options[0] || '';
      hostPickQuestion(winQ, -1);
    };

    return (
      <div className="page page--game fade-in">
        <Blobs palette="vote" />
        <TopBar />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>
          <SubjectCard />
          <PlayerQuestionVote
            questions={options}
            questionIndices={[]}
            hotSeatPlayerName={player?.name || 'Unknown'}
            isHotSeatPlayer={isHotSeat}
            onTimerEnd={handleVoteEnd}
          />
          <Scores />
        </div>
      </div>
    );
  }

  // ── Hot-Take: Writing questions ────────────────────────────
  if (isExposer && phase === 'submitting-questions') {
    return (
      <div className="page page--game fade-in">
        <Blobs palette="vote" />
        <TopBar />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>
          <SubjectCard />
          {isHotSeat ? (
            <div className="glass glass-strong" style={{ textAlign: 'center', padding: '28px 18px', borderRadius: 28 }}>
              <div style={{ fontSize: 36, marginBottom: 10 }}>🪑</div>
              <p className="display" style={{ fontSize: 17 }}>you're in the hot seat</p>
              <p style={{ color: 'var(--ink-soft)', fontSize: 13, marginTop: 6 }}>players are writing questions for you…</p>
              <div style={{ marginTop: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)', textTransform: 'uppercase' }}>submitted</span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>{gameState.submittedQuestions?.length ?? 0}/{total - 1}</span>
                </div>
                <div className="progress"><div className="progress-bar" style={{ width: `${((gameState.submittedQuestions?.length ?? 0) / Math.max(total - 1, 1)) * 100}%` }} /></div>
              </div>
            </div>
          ) : (
            <QuestionSubmitPhase hotSeatPlayerName={player?.name || 'Unknown'} onTimerEnd={advance} />
          )}
          <Scores />
        </div>
      </div>
    );
  }

  // ── Hot-Take: Voting on questions ──────────────────────────
  if (isExposer && phase === 'voting-question') {
    return (
      <div className="page page--game fade-in">
        <Blobs palette="vote" />
        <TopBar />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>
          <SubjectCard />
          <QuestionVotePhase hotSeatPlayerName={player?.name || 'Unknown'} onTimerEnd={advance} />
          <Scores />
        </div>
      </div>
    );
  }

  // ── Hot-Take: Answering ────────────────────────────────────
  if (isExposer && phase === 'answering') {
    return (
      <div className="page page--game fade-in">
        <Blobs palette={blobPalette} />
        <TopBar />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>
          <SubjectCard />
          <QuestionCard question={gameState.currentQuestion || 'no question selected'} />
          {isHotSeat ? (
            <button className="btn btn-degen" onClick={advance} style={{ width: '100%' }}>{LABELS.imDone}</button>
          ) : (
            <p className="mono" style={{ textAlign: 'center', color: 'var(--ink-faint)', fontSize: 11, textTransform: 'lowercase' }}>
              listen to {(player?.name || '').toLowerCase()}'s answer…
            </p>
          )}
          <Scores />
        </div>
      </div>
    );
  }

  const votesLocked = timeLeft === 0;
  const showReveal = votesIn >= voterCount || votesLocked;

  const cue = playCue({
    isHotSeat,
    hasVoted,
    myVote: myVote ?? null,
    playerName: player?.name ?? 'they',
    votesIn,
    voterCount,
  });

  const finishAnswer = () => {
    if (isClassicMode && phase === 'answering') forceAdvanceRound();
    else advance();
  };

  // ── Classic / Custom / Voting-honesty ─────────────────────
  return (
    <div className="page page--game has-dock fade-in">
      <Blobs palette={blobPalette} />
      <div className="page-scroll scroll-no-bar">
      <TopBar />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>

        <div className="turn-cue" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
          <div>
            <p className="display" style={{ fontSize: 22, lineHeight: 1.05 }}>{cue.title}</p>
            <p style={{ color: 'var(--ink-soft)', fontSize: 14 }}>{cue.detail}</p>
          </div>
          <span className="mono" style={{ fontSize: 22, color: timeLeft <= 3 ? 'var(--coral)' : 'var(--acid)' }} aria-label={`${timeLeft} seconds left`}>
            {timeLeft}
          </span>
        </div>
        {tableNote && <p className="rise-in" style={{ textAlign: 'center', color: 'var(--ink-soft)', fontSize: 14 }}>{tableNote}</p>}
        <FeelToggle />

        <SubjectCard />

        {/* Question */}
        <QuestionCard question={gameState.currentQuestion} />

        {/* Pot only matters when someone actually paid in */}
        {gameState.buyInAmount > 0 && !hostConsole && !isHotSeat && <PotRow />}

        {/* === HOST VIEW (screen-only host). A seated host plays instead. === */}
        {hostConsole ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Vote results (compact) */}
            <div style={{ display: 'flex', justifyContent: 'center', gap: 20, padding: '8px 0' }}>
              <div style={{ textAlign: 'center' }}>
                <p className="money" style={{ fontSize: 24, color: 'var(--azure)' }}>
                  {Object.values(gameState.votes).filter(v => v === 'transparent').length}
                </p>
                <p className="mono" style={{ fontSize: 9, color: 'var(--ink-faint)' }}>😇 truth</p>
              </div>
              <div style={{ width: 1, background: 'var(--glass-stroke)' }} />
              <div style={{ textAlign: 'center' }}>
                <p className="money" style={{ fontSize: 24, color: 'var(--tangerine)' }}>
                  {Object.values(gameState.votes).filter(v => v === 'fake').length}
                </p>
                <p className="mono" style={{ fontSize: 9, color: 'var(--ink-faint)' }}>🤥 bluff</p>
              </div>
            </div>

            {/* Progress */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div className="progress" style={{ flex: 1 }}>
                <div className="progress-bar" style={{ width: `${(votesIn / Math.max(voterCount, 1)) * 100}%` }} />
              </div>
              <span className="mono" style={{ fontSize: 9, color: 'var(--ink-faint)' }}>{votesIn}/{voterCount}</span>
            </div>

            {/* Host controls */}
            <p style={{ textAlign: 'center', color: 'var(--ink-soft)', fontSize: 14 }}>
              {votesIn} of {voterCount} have voted
            </p>

            {/* Solo test controls */}
            {isTestMode && (
              <button
                onClick={testAutoVote}
                className="mono"
                style={{
                  fontSize: 10, color: 'var(--tangerine)', background: 'rgba(255,138,42,0.08)',
                  border: '1px solid rgba(255,138,42,0.2)', borderRadius: 100, cursor: 'pointer',
                  padding: '8px 0', width: '100%', textTransform: 'uppercase', letterSpacing: '0.08em',
                  fontWeight: 600,
                }}
              >
                simulate player votes
              </button>
            )}

            <Scores />

            <button
              onClick={() => setShowEndConfirm(true)}
              className="mono"
              style={{ fontSize: 11, color: 'var(--ink-faint)', background: 'none', border: 'none', cursor: 'pointer', padding: '12px 0', alignSelf: 'center', textTransform: 'lowercase' }}
            >
              end game
            </button>
          </div>
        ) : isHotSeat ? (
          <HotSeatWaiting />
        ) : null}

        {!hostConsole && <Scores />}
      </div>
      </div>

      <div className="action-dock">
        {showReveal && !hostConsole ? (
          <div className={prefersReducedMotion() ? 'glass glass-strong' : 'glass glass-strong rise-in'} style={{ padding: '14px 16px', borderRadius: 20 }}>
            <p className="display" style={{ fontSize: 18, textAlign: 'center', marginBottom: 8 }}>
              {votesLocked && votesIn < voterCount ? 'time’s up' : 'votes are in'}
            </p>
            {gameState.players.filter(p => p.id !== gameState.currentPlayerInHotSeat).map(p => (
              <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, padding: '4px 0' }}>
                <span>{(p.name || 'player').toLowerCase()}</span>
                <span style={{ color: gameState.votes[p.id] === 'fake' ? 'var(--tangerine)' : 'var(--azure)', fontWeight: 700 }}>
                  {gameState.votes[p.id] === 'fake' ? 'bluff' : gameState.votes[p.id] === 'transparent' ? 'truth' : 'no vote'}
                </span>
              </div>
            ))}
          </div>
        ) : hostConsole ? (
          <button
            className="btn btn-degen"
            type="button"
            onClick={() => { setAutoAdvanced(gameState.currentRound ?? 0); forceAdvanceRound(); }}
          >
            {votesIn >= voterCount ? 'next player' : `next player · ${votesIn} of ${voterCount}`}
          </button>
        ) : isHotSeat ? (
          <>
            <button
              className="btn btn-degen"
              type="button"
              onClick={finishAnswer}
              disabled={votesIn < voterCount}
              style={{ opacity: votesIn < voterCount ? 0.55 : 1 }}
            >
              {votesIn < voterCount ? `waiting · ${votesIn} of ${voterCount}` : LABELS.imDone}
            </button>
            {isClassicMode && (
              <button className="btn-quiet" type="button" onClick={skipQuestion}>
                skip this question
                {gameState.buyInAmount > 0
                  ? (subMode === 'all-or-nothing' ? ' · lose your buy-in' : ' · lose 15%')
                  : ''}
              </button>
            )}
          </>
        ) : (
          <VoteButtons />
        )}
      </div>

      {/* End Game confirmation */}
      <AnimatePresence>
        {showEndConfirm && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="scrim"
            style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
            onClick={() => setShowEndConfirm(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
              onClick={e => e.stopPropagation()}
              className="glass glass-strong"
              style={{ padding: '28px 24px', maxWidth: 320, width: '100%', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 16, borderRadius: 28 }}
            >
              <div>
                <p className="display" style={{ fontSize: 18, marginBottom: 6 }}>end this game?</p>
                <p style={{ fontSize: 13, color: 'var(--ink-soft)', lineHeight: 1.5 }}>this will end the game for all players and move to the results screen.</p>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  onClick={() => setShowEndConfirm(false)}
                  className="glass-flat"
                  style={{ flex: 1, height: 44, cursor: 'pointer', color: 'var(--ink-faint)', fontSize: 14, fontWeight: 600 }}
                >
                  cancel
                </button>
                <button
                  onClick={() => { setShowEndConfirm(false); endGameNow(); }}
                  style={{ flex: 1, height: 44, borderRadius: 16, background: 'rgba(255,92,92,0.12)', border: '1px solid rgba(255,92,92,0.3)', color: 'var(--coral)', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
                >
                  end game
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Raise sheet, opened from the pot row. No second floating launcher. */}
      <AnimatePresence>{showRaise && <RaisePot launched onClose={() => setShowRaise(false)} />}</AnimatePresence>
    </div>
  );
};
