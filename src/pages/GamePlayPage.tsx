import React, { useEffect, useCallback, useState } from 'react';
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
import { questionIndices } from '../lib/spice';
import { StorytellerPhase } from '../components/StorytellerPhase';
import { Blobs, BackButton, Avatar, SolMark, WalletChip } from '../components';
import { isDevMode, isStakedRoom, FREE_SKIP_COPY } from '../lib/ui';
import { remainingSeconds } from '../lib/sharedRound';
import { canLockVotes, canSubmitExposerQuestion, creditsOf, eligibleWriterCount, isFinaleRound, resolvedRoundCount } from '../lib/gameDesign';

export const GamePlayPage: React.FC = () => {
  const navigate = useNavigate();
  const { gameState, castVote, advanceHotTakePhase, forceAdvanceRound, endGameNow, pollGameState, hostPickQuestion, sendQuestionsToVote, storytellerChoose, storytellerAdvance, skipQuestion, castStakeVote, testAutoVote, submitQuestion, voteForQuestion, resetGame, endGrilling, lockVotes, playDigDeeper } = useGame();
  const { publicKey } = usePrivyWallet();

  const isTestMode = gameState?.roomCode === '000-000';
  const myWallet = isTestMode ? 'test-host' : (publicKey?.toBase58() ?? '');
  const isHost   = myWallet === gameState?.hostWallet;
  const isHotSeat = myWallet === gameState?.currentPlayerInHotSeat;
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [autoAdvanced, setAutoAdvanced] = useState<number | null>(null);
  const [showRaise, setShowRaise] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const isDev = isDevMode();

  useEffect(() => {
    if (gameState?.gameStatus === 'gameover') navigate('/gameover');
    if (gameState?.gameStatus === 'cancelled') navigate('/', { replace: true });
  }, [gameState?.gameStatus, navigate]);

  // Poll every 3s as Realtime fallback
  useEffect(() => {
    if (!gameState || gameState.gameStatus !== 'playing') return;
    const interval = setInterval(() => { pollGameState(); }, import.meta.env.VITE_E2E_AUTH === 'true' ? 800 : 3000);
    return () => clearInterval(interval);
  }, [gameState?.gameStatus, pollGameState]);

  // Auto-demo: simulate the full game flow in test mode
  useEffect(() => {
    if (!gameState || gameState.roomCode !== '000-000' || gameState.gameStatus !== 'playing') return;
    const phase = gameState.gamePhase;

    // Classic: auto-vote after question appears
    if (phase === 'answering') {
      const t = setTimeout(() => { advanceHotTakePhase(); }, 1500);
      return () => clearTimeout(t);
    }
    if (phase === 'cross-exam') {
      const t = setTimeout(() => { endGrilling(); }, 1500);
      return () => clearTimeout(t);
    }
    if (phase === 'voting-honesty' && gameState.voteCount === 0) {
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

  // Auto-advance when host detects all votes are in
  useEffect(() => {
    if (!gameState || !isHost || gameState.gameStatus !== 'playing') return;
    const currentRound = gameState.currentRound ?? 0;
    if (autoAdvanced === currentRound) return;
    const phase = gameState.gamePhase;
    const hotSeatWallet = gameState.currentPlayerInHotSeat;
    const eligible = gameState.players.filter(p => p.id !== hotSeatWallet).length;
    const needed = Math.max(eligible, 1);
    if (gameState.voteCount >= needed && needed > 0) {
      const t = setTimeout(() => {
        setAutoAdvanced(currentRound);
        // Route to the correct advance function based on current phase
        if (phase === 'storyteller-voting') {
          storytellerAdvance();
        } else if (phase === 'voting-honesty') {
          advanceHotTakePhase();
        }
      }, 2000);
      return () => clearTimeout(t);
    }
  }, [gameState?.voteCount, gameState?.currentRound, gameState?.gamePhase, isHost, autoAdvanced, forceAdvanceRound, storytellerAdvance, advanceHotTakePhase]);

  const advance = useCallback(() => {
    if (isHost || isHotSeat) advanceHotTakePhase();
  }, [advanceHotTakePhase, isHost, isHotSeat]);

  // Shared deadline: host advances timed phases when the DB deadline hits.
  useEffect(() => {
    if (!gameState || !isHost || gameState.gameStatus !== 'playing') return;
    const deadline = gameState.phaseDeadlineAt;
    if (!deadline) return;
    const phase = gameState.gamePhase;
    const tick = () => {
      if (remainingSeconds(deadline) > 0) return;
      if (phase === 'submitting-questions' || phase === 'voting-question') advanceHotTakePhase();
      if (phase === 'storyteller-telling') storytellerAdvance();
      if (phase === 'cross-exam') endGrilling();
      if (phase === 'storyteller-prep' && isHotSeat) { /* hot seat chooses; host can wait */ }
      if (phase === 'storyteller-reveal') storytellerAdvance();
      if ((phase === 'voting-honesty' || phase === 'storyteller-voting') && (gameState.voteCount ?? 0) >= 1) lockVotes();
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [gameState?.phaseDeadlineAt, gameState?.gamePhase, gameState?.gameStatus, gameState?.voteCount, isHost, isHotSeat, advanceHotTakePhase, storytellerAdvance, endGrilling, lockVotes]);

  if (!gameState) return null;

  const player     = gameState.players.find(p => p.id === gameState.currentPlayerInHotSeat);
  const hasVoted   = !!gameState.votes[myWallet];
  const isExposer  = gameState.questionMode === 'exposer' || (gameState.questionMode === 'free-for-all' && gameState.currentRoundMode === 'exposer');
  const phase      = gameState.gamePhase;
  const round      = (gameState.currentRound ?? 0) + 1;
  const total      = resolvedRoundCount(gameState.numQuestions, gameState.players.length);
  const finale     = isFinaleRound(gameState.currentRound ?? 0, total);
  const hostPlays  = gameState.hostPlays !== false;
  const credits    = creditsOf(gameState.playerCredits, myWallet);
  const canWrite   = canSubmitExposerQuestion({
    wallet: myWallet,
    hostWallet: gameState.hostWallet ?? '',
    hostPlays: gameState.hostPlays,
    hotSeatId: gameState.currentPlayerInHotSeat,
    playerIds: gameState.players.map(p => p.id),
  });
  const writerCount = Math.max(eligibleWriterCount(gameState.players, gameState.currentPlayerInHotSeat), 1);
  const votesIn    = gameState.voteCount;
  const voterCount = Math.max(gameState.players.filter(p => p.id !== gameState.currentPlayerInHotSeat).length, 1);
  const myVote     = gameState.votes[myWallet];
  const staked     = isStakedRoom(gameState.buyInAmount);
  const allVotesIn = votesIn >= voterCount;

  // blob palette changes when vote is cast
  const blobPalette = myVote === 'transparent' ? 'truth' : myVote === 'fake' ? 'bluff' : 'vote';

  // ── Top bar ────────────────────────────────────────────────
  const TopBar = () => (
    <div style={{ width: '100%', paddingTop: 16, marginBottom: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'relative' }}>
      <BackButton onClick={() => setShowMenu(m => !m)} />
      {showMenu && (
        <div role="menu" style={{ position: 'absolute', top: 64, left: 0, zIndex: 50, background: '#141414', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 16, padding: 6, display: 'flex', flexDirection: 'column', minWidth: 160 }}>
          <button role="menuitem" onClick={() => { setShowMenu(false); resetGame(); navigate('/'); }} style={{ background: 'none', border: 'none', color: '#fff', fontSize: 15, textAlign: 'left', padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>leave game</button>
          {isHost && (
            <button role="menuitem" onClick={() => { setShowMenu(false); setShowEndConfirm(true); }} style={{ background: 'none', border: 'none', color: 'var(--coral)', fontSize: 15, textAlign: 'left', padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>end game</button>
          )}
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span className="mono" style={{ fontSize: 13, color: '#FFD600' }}>{round} / {total}</span>
        {finale && <span className="chip" style={{ fontSize: 10, color: 'var(--acid)' }}>2x finale</span>}
        {gameState.questionMode === 'free-for-all' && gameState.currentRoundMode && (
          <span className="mono" style={{ fontSize: 13, color: 'var(--tangerine)' }}>{gameState.currentRoundMode}</span>
        )}
        <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{credits} cr</span>
        {staked && <WalletChip />}
      </div>
    </div>
  );

  // ── Subject card ────────────────────────────────────────────
  const SubjectCard = () => (
    <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '0 4px' }}>
      <Avatar emoji="🔥" color="var(--pink)" size={40} />
      <div style={{ flex: 1 }}>
        <p className="display" style={{ fontSize: 20, lineHeight: 1.2, color: '#fff' }}>
          {(player?.name ?? 'unknown').toLowerCase()}{isHotSeat ? ' (you)' : ''}
        </p>
        <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)' }}>in the hot seat</p>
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
        style={{ padding: '8px 4px', textAlign: 'left', width: '100%' }}
        key={question}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      >
        <p className="display" style={{ fontSize: 32, lineHeight: '38px', fontWeight: 800, color: '#fff' }}>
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
  const VoteButtons = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
      <div className="vote-wrap">
        <motion.button
          className={`vote-btn is-truth ${myVote === 'transparent' ? 'selected' : ''}`}
          onClick={() => castVote('transparent')}
          disabled={hasVoted}
          whileTap={{ scale: 0.93 }}
          animate={myVote === 'transparent' ? { animation: 'voteThump 0.3s ease' } : {}}
          style={myVote === 'transparent' ? { flex: 1.15 } : {}}
        >
          <span style={{ fontSize: 16, fontWeight: 800 }}>transparent</span>
        </motion.button>
        <motion.button
          className={`vote-btn is-bluff ${myVote === 'fake' ? 'selected' : ''}`}
          onClick={() => castVote('fake')}
          disabled={hasVoted}
          whileTap={{ scale: 0.93 }}
          animate={myVote === 'fake' ? { animation: 'voteThump 0.3s ease' } : {}}
          style={myVote === 'fake' ? { flex: 1.15 } : {}}
        >
          <span style={{ fontSize: 16, fontWeight: 800 }}>fake</span>
        </motion.button>
      </div>

      <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', textAlign: 'center' }}>
        {votesIn} of {voterCount} voted
      </p>
      {staked && (
        <button onClick={() => setShowRaise(true)} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.55)', fontSize: 13, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}>
          raise the pot
        </button>
      )}
    </div>
  );

  // ── Hot seat waiting view ──────────────────────────────────
  const isClassicMode = gameState.questionMode === 'classic' || (gameState.questionMode === 'free-for-all' && gameState.currentRoundMode === 'classic');
  const subMode = gameState.classicSubMode ?? 'all-or-nothing';

  const HotSeatWaiting = () => (
    <div className="glass glass-strong" style={{ textAlign: 'center', padding: '28px 22px', borderRadius: 28, width: '100%' }}>
      <p className="display" style={{ fontSize: 18, marginBottom: 8, color: 'var(--ink-soft)' }}>
        answer out loud. the table is voting.
      </p>
      <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', marginTop: 8 }}>{votesIn} of {voterCount} voted</p>
      <button className="btn-degen" onClick={advance} style={{ marginTop: 20, width: '100%' }}>
        done answering ✓
      </button>
      {isClassicMode && (
        <button
          onClick={skipQuestion}
          style={{
            marginTop: 10, width: '100%', padding: '12px 0', borderRadius: 16,
            background: 'rgba(255,92,92,0.10)', border: '1px solid rgba(255,92,92,0.28)',
            color: '#FF5C5C', fontSize: 13, fontWeight: 700, cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          skip question · {staked ? (subMode === 'all-or-nothing' ? 'lose entire buy-in' : 'lose 15%') : FREE_SKIP_COPY /* TODO(Ezven): free-mode skip copy */}
        </button>
      )}
    </div>
  );

  // ── Scores ─────────────────────────────────────────────────
  const Scores = () => {
    const scores = gameState.scores ?? {};
    if (!Object.keys(scores).length) return null;
    return (
      <div style={{ marginTop: 4 }}>
        <p className="label" style={{ marginBottom: 8 }}>scores</p>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {gameState.players.map((p, i) => {
            const s = scores[p.id];
            return (
              <div key={p.id} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                height: 48, padding: '0 4px', borderBottom: '1px solid rgba(255,255,255,0.08)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {p.id === myWallet && <span aria-label="you" style={{ width: 6, height: 6, borderRadius: 3, background: 'var(--pink)' }} />}
                  <span style={{ fontSize: 15, fontWeight: 600, color: '#fff' }}>{(p.name || `p${i+1}`).toLowerCase()}</span>
                </div>
                <span className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)' }}>
                  {s ? `${s.points ?? 0} pts` : '0 pts'}
                </span>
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
              phase={phase as 'storyteller-prep' | 'storyteller-telling' | 'storyteller-voting' | 'storyteller-reveal'}
              spice={gameState.spice === 'spicy' ? 'spicy' : 'mild'}
              scoreDeltas={gameState.lastRoundDeltas}
              onLockVotes={lockVotes}
              canLock={canLockVotes(votesIn, remainingSeconds(gameState.phaseDeadlineAt, 1) <= 0)}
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
              phaseDeadlineAt={gameState.phaseDeadlineAt}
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
              allowedIndices={gameState.spice === 'spicy' ? undefined : questionIndices('mild')}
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
                  <span className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>{gameState.submittedQuestions?.length ?? 0}/{writerCount}</span>
                </div>
                <div className="progress"><div className="progress-bar" style={{ width: `${((gameState.submittedQuestions?.length ?? 0) / writerCount) * 100}%` }} /></div>
              </div>
            </div>
          ) : canWrite ? (
            <QuestionSubmitPhase hotSeatPlayerName={player?.name || 'Unknown'} onTimerEnd={advance} phaseDeadlineAt={gameState.phaseDeadlineAt} />
          ) : (
            <div className="glass glass-strong" style={{ textAlign: 'center', padding: '28px 18px', borderRadius: 28 }}>
              <p className="display" style={{ fontSize: 17 }}>players are writing questions</p>
              <p style={{ color: 'var(--ink-soft)', fontSize: 13, marginTop: 6 }}>{gameState.submittedQuestions?.length ?? 0}/{writerCount} submitted</p>
            </div>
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
          <QuestionVotePhase hotSeatPlayerName={player?.name || 'Unknown'} onTimerEnd={advance} phaseDeadlineAt={gameState.phaseDeadlineAt} />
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
            <button className="btn-degen" onClick={advance} style={{ width: '100%' }}>done answering ✓</button>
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

  if (phase === 'answering' && !isExposer) {
    return (
      <div className="page page--game fade-in">
        <Blobs palette={blobPalette} />
        <TopBar />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>
          <SubjectCard />
          <QuestionCard question={gameState.currentQuestion} />
          {isHotSeat ? (
            <div className="glass glass-strong" style={{ textAlign: 'center', padding: '28px 22px', borderRadius: 28, width: '100%' }}>
              <p className="display" style={{ fontSize: 18, marginBottom: 8, color: 'var(--ink-soft)' }}>
                answer out loud.
              </p>
              <button className="btn-degen" onClick={advance} style={{ marginTop: 12, width: '100%' }}>done answering ✓</button>
              {isClassicMode && (
                <button
                  onClick={skipQuestion}
                  style={{
                    marginTop: 10, width: '100%', padding: '12px 0', borderRadius: 16,
                    background: 'rgba(255,92,92,0.10)', border: '1px solid rgba(255,92,92,0.28)',
                    color: '#FF5C5C', fontSize: 13, fontWeight: 700, cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  skip question · {staked ? (subMode === 'all-or-nothing' ? 'lose entire buy-in' : 'lose 15%') : FREE_SKIP_COPY}
                </button>
              )}
            </div>
          ) : (
            <p className="mono" style={{ textAlign: 'center', color: 'var(--ink-faint)', fontSize: 11 }}>
              listen to {(player?.name || '').toLowerCase()}'s answer…
            </p>
          )}
          {isHost && !isHotSeat && (
            <button className="btn-degen" onClick={advance} style={{ width: '100%' }}>done answering ✓</button>
          )}
          <Scores />
        </div>
      </div>
    );
  }

  if (phase === 'cross-exam') {
    const seconds = remainingSeconds(gameState.phaseDeadlineAt, 35);
    return (
      <div className="page page--game fade-in">
        <Blobs palette="vote" />
        <TopBar />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>
          <SubjectCard />
          <QuestionCard question={gameState.currentQuestion || gameState.storytellerPrompt || ''} />
          <div className="glass glass-strong" style={{ textAlign: 'center', padding: '24px 18px', borderRadius: 28 }}>
            <p className="display" style={{ fontSize: 20 }}>grill them</p>
            <p style={{ color: 'var(--ink-soft)', fontSize: 13, marginTop: 6 }}>ask out loud. voting opens when the table is ready.</p>
            <p className="mono" style={{ marginTop: 12, color: 'var(--acid)' }}>{seconds}s</p>
            {gameState.digDeeper?.callout && (
              <p style={{ marginTop: 12, color: 'var(--pink)', fontWeight: 700 }}>
                {gameState.digDeeper.callout.name} played Dig Deeper! Ask one sharp follow-up.
              </p>
            )}
          </div>
          {gameState.players.some(p => p.id === myWallet) && (
            <button className="btn-degen" onClick={() => playDigDeeper()} style={{ width: '100%' }}>
              dig deeper
            </button>
          )}
          {(isHost || isHotSeat) && (
            <button className="btn-degen" onClick={() => endGrilling()} style={{ width: '100%' }}>
              ready to vote / end grilling
            </button>
          )}
          <Scores />
        </div>
      </div>
    );
  }

  // ── Classic / Custom / Voting-honesty ─────────────────────
  return (
    <div className="page page--game fade-in">
      <Blobs palette={blobPalette} />
      <TopBar />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>

        <SubjectCard />

        {/* Question */}
        <QuestionCard question={gameState.currentQuestion} />

        {/* Pot + Raise row */}
        {staked && !isHost && !isHotSeat && <PotRow />}

        {gameState.winningQuestionAuthor && isExposer && (
          <p className="mono" style={{ textAlign: 'center', color: 'var(--pink)', fontSize: 12 }}>
            question by {(gameState.players.find(p => p.id === gameState.winningQuestionAuthor)?.name || 'a player').toLowerCase()} · +1 / +10 credits
          </p>
        )}

        {/* === HOST VIEW === */}
        {isHost && (!hostPlays || isHotSeat) ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Vote results */}
            <div style={{ display: 'flex', justifyContent: 'center', gap: 48, padding: '8px 0' }}>
              <div style={{ textAlign: 'center' }}>
                <p className="money" style={{ fontSize: 40, color: 'var(--azure)' }}>
                  {Object.values(gameState.votes).filter(v => v === 'transparent').length}
                </p>
                <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)' }}>transparent</p>
              </div>
              <div style={{ textAlign: 'center' }}>
                <p className="money" style={{ fontSize: 40, color: 'var(--tangerine)' }}>
                  {Object.values(gameState.votes).filter(v => v === 'fake').length}
                </p>
                <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)' }}>fake</p>
              </div>
            </div>

            {isHotSeat && hostPlays && <HotSeatWaiting />}

            {/* Host controls: one primary action */}
            <motion.button
              className="btn-degen"
              onClick={() => { setAutoAdvanced(gameState.currentRound ?? 0); lockVotes(); }}
              disabled={!canLockVotes(votesIn, remainingSeconds(gameState.phaseDeadlineAt, 1) <= 0) && !isDev}
              whileTap={{ scale: 0.96 }}
              style={{ width: '100%', height: 56, borderRadius: 28 }}
            >
              {allVotesIn ? 'next round →' : 'lock votes & continue'}
            </motion.button>

            {/* Dev-only test controls (?dev=1) */}
            {isDev && isTestMode && (
              <button
                onClick={testAutoVote}
                className="mono"
                style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', background: 'none', border: '1px dashed rgba(255,255,255,0.2)', borderRadius: 100, cursor: 'pointer', padding: '8px 0', width: '100%', textTransform: 'uppercase', letterSpacing: '0.08em' }}
              >
                dev · simulate votes
              </button>
            )}

            <Scores />
          </div>
        ) : isHotSeat ? (
          /* === HOT SEAT PLAYER VIEW === */
          <HotSeatWaiting />
        ) : (
          /* === VOTER VIEW === */
          <>
            <VoteButtons />
            {isHost && hostPlays && (
              <button className="btn-degen" onClick={() => lockVotes()} disabled={!canLockVotes(votesIn, remainingSeconds(gameState.phaseDeadlineAt, 1) <= 0)} style={{ width: '100%' }}>
                lock votes & continue
              </button>
            )}
          </>
        )}

        {!isHost && <Scores />}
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

      {/* Raise the Pot — visible during answering/voting phases */}
      {staked && gameState.gamePhase === 'answering' && showRaise && <RaisePot />}
    </div>
  );
};
