import React, { useEffect, useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { QuestionSubmitPhase } from '../components/QuestionSubmitPhase';
import { QuestionVotePhase } from '../components/QuestionVotePhase';
import { HostQuestionPicker } from '../components/HostQuestionPicker';
import { PlayerQuestionVote } from '../components/PlayerQuestionVote';
import { PowerupHand } from '../components/PowerupHand';
import { CoinBalance } from '../components/CoinMark';
import { QUESTIONS } from '../types/game';
import { questionIndices } from '../lib/spice';
import { StorytellerPhase } from '../components/StorytellerPhase';
import { LiarRound } from '../components/LiarRound';
import { Blobs, BackButton, Avatar, SolMark, WalletChip } from '../components';
import { isDevMode, isStakedRoom } from '../lib/ui';
import { remainingSeconds } from '../lib/sharedRound';
import { canLockVotes, canSubmitExposerQuestion, creditsOf, eligibleVoterCount, eligibleWriterCount, isFinaleRound, resolvedRoundCount, showModeCue } from '../lib/gameDesign';
import { eligibleQuestionVoters, questionVoteLabel } from '../lib/week1';
import { ActionDock, PillChip, ScoresDrawer, SecondaryButton } from '../components/GameChrome';
import { MuteButton, PromptStage, SpotlightCard, TensionBar, VoterDots } from '../components/StageBits';
import { interruptionActive, interruptionDeadline } from '../lib/sharedRound';
import { tapFeedback } from '../utils/feedback';

export const GamePlayPage: React.FC = () => {
  const navigate = useNavigate();
  const { gameState, castVote, advanceHotTakePhase, endGameNow, pollGameState, hostPickQuestion, sendQuestionsToVote, storytellerChoose, storytellerAdvance, castLiarVote, liarAdvance, skipQuestion, castStakeVote, testAutoVote, submitQuestion, voteForQuestion, resetGame, endGrilling, lockVotes, playDigDeeper, boostQuestion, offerAnswer, takeOffer } = useGame();
  const { publicKey } = usePrivyWallet();

  const isTestMode = gameState?.roomCode === '000-000';
  const myWallet = isTestMode ? 'test-host' : (publicKey?.toBase58() ?? '');
  const isHost   = myWallet === gameState?.hostWallet;
  const isHotSeat = myWallet === gameState?.currentPlayerInHotSeat;
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [autoAdvanced, setAutoAdvanced] = useState<number | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [showScores, setShowScores] = useState(false);
  const [writeDock, setWriteDock] = useState<React.ReactNode>(null);
  const highlightLock = useRef(false);
  const [highlighting, setHighlighting] = useState(false);
  const cueHold = useRef<{ round: number; show: boolean; mode: string } | null>(null);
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
    const eligible = eligibleVoterCount(gameState.players, gameState.currentRound ?? 0, hotSeatWallet);
    const needed = Math.max(eligible, 1);
    const liarVotesIn = Object.keys(gameState.liarVotes ?? {}).length;
    if (phase === 'liar-vote' && liarVotesIn >= gameState.players.length && gameState.players.length > 0) {
      const t = setTimeout(() => {
        setAutoAdvanced(currentRound);
        liarAdvance();
      }, 800);
      return () => clearTimeout(t);
    }
    if (gameState.voteCount >= needed && needed > 0) {
      const t = setTimeout(() => {
        setAutoAdvanced(currentRound);
        // Route to the correct advance function based on current phase
        if (phase === 'storyteller-voting') {
          storytellerAdvance();
        } else if (phase === 'voting-honesty') {
          advanceHotTakePhase();
        } else if (phase === 'liar-vote') {
          liarAdvance();
        }
      }, 2000);
      return () => clearTimeout(t);
    }
  }, [gameState?.voteCount, gameState?.liarVotes, gameState?.currentRound, gameState?.gamePhase, isHost, autoAdvanced, storytellerAdvance, liarAdvance, advanceHotTakePhase]);

  const advance = useCallback(() => {
    if (isHost || isHotSeat) advanceHotTakePhase();
  }, [advanceHotTakePhase, isHost, isHotSeat]);

  const livePhase = useRef({
    phase: gameState?.gamePhase,
    deadline: gameState?.phaseDeadlineAt,
    voteCount: gameState?.voteCount ?? 0,
    playing: gameState?.gameStatus === 'playing',
  });
  livePhase.current = {
    phase: gameState?.gamePhase,
    deadline: gameState?.phaseDeadlineAt,
    voteCount: gameState?.voteCount ?? 0,
    playing: gameState?.gameStatus === 'playing',
  };

  // Shared deadline: host advances timed phases when the DB deadline hits.
  // Always read the latest phase so a stale tick cannot skip answering or grilling.
  useEffect(() => {
    if (!isHost) return;
    const tick = () => {
      const live = livePhase.current;
      if (!live.playing || !live.deadline) return;
      if (remainingSeconds(live.deadline) > 0) return;
      if (live.phase === 'submitting-questions' || live.phase === 'voting-question') advanceHotTakePhase();
      if (live.phase === 'storyteller-telling') storytellerAdvance();
      if (live.phase === 'cross-exam') endGrilling();
      if (live.phase === 'storyteller-reveal') storytellerAdvance();
      if (live.phase === 'liar-discuss' || live.phase === 'liar-vote' || live.phase === 'liar-reveal') liarAdvance();
      if ((live.phase === 'voting-honesty' || live.phase === 'storyteller-voting') && live.voteCount >= 1) lockVotes();
    };
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [isHost, advanceHotTakePhase, storytellerAdvance, liarAdvance, endGrilling, lockVotes]);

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
  const votesIn    = Math.max(gameState.voteCount ?? 0, Object.keys(gameState.votes ?? {}).length);
  const voterCount = Math.max(eligibleVoterCount(gameState.players, gameState.currentRound ?? 0, gameState.currentPlayerInHotSeat), 1);
  const myVote     = gameState.votes[myWallet];
  const staked     = isStakedRoom(gameState.buyInAmount);
  const allVotesIn = votesIn >= voterCount;

  // blob palette changes when vote is cast
  const blobPalette = myVote === 'transparent' ? 'truth' : myVote === 'fake' ? 'bluff' : 'vote';

  // ── Top bar ────────────────────────────────────────────────
  const TopBar = () => (
    <>
    <TensionBar
      phase={phase}
      deadline={interruptionActive(gameState.digDeeper?.crackedAt) ? interruptionDeadline(gameState.digDeeper?.crackedAt) : gameState.phaseDeadlineAt}
      totalSeconds={interruptionActive(gameState.digDeeper?.crackedAt) ? 10 : undefined}
    />
    <div className="top-bar">
      <BackButton onClick={() => setShowMenu(m => !m)} />
      {showMenu && (
        <div role="menu" style={{ position: 'absolute', top: 64, left: 0, zIndex: 50, background: '#141414', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 16, padding: 6, display: 'flex', flexDirection: 'column', minWidth: 160 }}>
          <button role="menuitem" onClick={() => { setShowMenu(false); resetGame(); navigate('/'); }} style={{ background: 'none', border: 'none', color: '#fff', fontSize: 15, textAlign: 'left', padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>leave game</button>
          {isHost && (
            <button role="menuitem" onClick={() => { setShowMenu(false); setShowEndConfirm(true); }} style={{ background: 'none', border: 'none', color: 'var(--coral)', fontSize: 15, textAlign: 'left', padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit' }}>end game</button>
          )}
        </div>
      )}
      <div className="top-bar-meta">
        <PillChip tone="gold">{round} / {total}</PillChip>
        <CoinBalance value={credits} />
        {phase !== 'storyteller-reveal' && phase !== 'liar-reveal' && <button
          type="button"
          aria-label="Scores"
          onClick={() => setShowScores(true)}
          className="mono"
          style={{ height: 28, padding: '0 10px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.72)', fontSize: 11, cursor: 'pointer' }}
        >
          standings
        </button>}
        {finale && <PillChip tone="acid">2x finale</PillChip>}
        {gameState.questionMode === 'free-for-all' && gameState.currentRoundMode && (
          <PillChip tone="pink">{gameState.currentRoundMode}</PillChip>
        )}
        {staked && <WalletChip />}
      </div>
      <MuteButton />
    </div>
    </>
  );

  const modeNow = gameState.currentRoundMode ?? gameState.questionMode;
  const roundNow = gameState.currentRound ?? 0;
  if (!cueHold.current || cueHold.current.round !== roundNow) {
    cueHold.current = {
      round: roundNow,
      mode: modeNow,
      show: showModeCue({
        round: roundNow,
        questionMode: gameState.questionMode,
        mode: modeNow,
        previousMode: cueHold.current?.mode ?? null,
      }),
    };
  }

  const ModeCue = () => null;

  // ── Subject card ────────────────────────────────────────────
  const SubjectCard = () => (
    <div className="hot-seat-row">
      <Avatar emoji="🔥" color="var(--pink)" size={40} />
      <p className="display" style={{ fontSize: 20, lineHeight: 1.2, color: '#fff' }}>
        {(player?.name ?? 'unknown').toLowerCase()}<span className="hot-seat-dot">·</span>hot seat
      </p>
    </div>
  );

  // ── Question card ──────────────────────────────────────────
  const QuestionCard = ({ question, answer, crack }: { question: string; answer?: string; crack?: boolean }) => {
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

    const accent = gameState.currentRoundMode === 'exposer' || gameState.questionMode === 'exposer'
      ? '#a968ff'
      : gameState.currentRoundMode === 'storyteller' || gameState.questionMode === 'storyteller'
        ? '#ff3b8b'
        : gameState.currentRoundMode === 'liar' || gameState.questionMode === 'liar'
          ? '#ff8a4a'
          : '#4dc4ff';
    return (
      <SpotlightCard
        accent={accent}
      >
        <PromptStage followUp={crack ? gameState.digDeeper?.prompt : null} crackedAt={crack ? gameState.digDeeper?.crackedAt : null}>
          <p className="display" style={{ fontSize: 30, lineHeight: '36px', fontWeight: 800, color: '#fff', margin: 0, textAlign: 'center' }}>
            {renderQuestion(question)}
          </p>
          {answer && (
            <>
              <div style={{ width: '100%', borderTop: '1px solid rgba(255,255,255,0.08)', margin: '20px 0' }} />
              <p className="mono" style={{ fontSize: 10, letterSpacing: '0.14em', textTransform: 'uppercase', color: 'var(--ink-faint)', marginBottom: 10 }}>their answer</p>
              <p className="italic-serif" style={{ fontSize: 22, color: 'var(--ink)', lineHeight: 1.3 }}>{answer.toLowerCase()}</p>
            </>
          )}
        </PromptStage>
      </SpotlightCard>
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
        onClick={() => undefined}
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
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <motion.button
          className={`vote-btn is-truth ${myVote === 'transparent' ? 'selected' : ''}`}
          onClick={() => { tapFeedback(); castVote('transparent'); }}
          disabled={hasVoted}
          whileTap={{ scale: 0.93 }}
          style={{ height: 72, borderColor: myVote === 'transparent' ? 'var(--acid)' : undefined }}
        >
          <span style={{ fontSize: 16, fontWeight: 800 }}>{myVote === 'transparent' ? '✓ ' : ''}transparent</span>
        </motion.button>
        <motion.button
          className={`vote-btn is-bluff ${myVote === 'fake' ? 'selected' : ''}`}
          onClick={() => { tapFeedback(); castVote('fake'); }}
          disabled={hasVoted}
          whileTap={{ scale: 0.93 }}
          style={{ height: 72, borderColor: myVote === 'fake' ? 'var(--tangerine)' : undefined }}
        >
          <span style={{ fontSize: 16, fontWeight: 800 }}>{myVote === 'fake' ? '✓ ' : ''}fake</span>
        </motion.button>
      </div>
      {staked && (
        <button onClick={() => undefined} style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.55)', fontSize: 13, textDecoration: 'underline', cursor: 'pointer', fontFamily: 'inherit' }}>
          raise the pot
        </button>
      )}
    </div>
  );

  // ── Hot seat waiting view ──────────────────────────────────
  const HotSeatWaiting = () => (
    <div className="glass glass-strong" style={{ textAlign: 'center', padding: '22px 18px', borderRadius: 28, width: '100%' }}>
      <p className="display" style={{ fontSize: 18, marginBottom: 8, color: 'var(--ink-soft)' }}>
        the table is voting.
      </p>
    </div>
  );

  const ScoreSheet = () => (
    <ScoresDrawer
      open={showScores}
      onClose={() => setShowScores(false)}
      players={gameState.players}
      scores={gameState.scores}
      myWallet={myWallet}
    />
  );

  const isLiarRound = phase === 'liar-discuss' || phase === 'liar-vote' || phase === 'liar-reveal';
  if (isLiarRound) {
    return (
      <LiarRound
        gameState={gameState}
        myWallet={myWallet}
        isHost={isHost}
        round={round}
        total={total}
        onVote={castLiarVote}
        onAdvance={liarAdvance}
        onCrack={playDigDeeper}
        topBar={TopBar()}
        scoreSheet={phase !== 'liar-reveal' ? <ScoreSheet /> : null}
      />
    );
  }

  // ── Storyteller Mode (pure or free-for-all round) ────────────
  const isStorytellerRound = phase && phase.startsWith('storyteller-');
  if (isStorytellerRound) {
    return (
      <div className={`page page--game phase-shell fade-in${interruptionActive(gameState.digDeeper?.crackedAt) ? ' is-deeper' : ''}`}>
        <Blobs palette="story" />
        <div style={{ position: 'relative', zIndex: 1 }}>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body" style={{ position: 'relative', zIndex: 1 }}>
          <div className="center-group">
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
              players={gameState.players}
              scores={gameState.scores}
              myWallet={myWallet}
              crackPrompt={gameState.digDeeper?.prompt}
              crackedAt={gameState.digDeeper?.crackedAt}
            />
          </div>
        </div>
        <div className="phase-dock" style={{ position: 'relative', zIndex: 1 }}>
          {phase === 'storyteller-prep' && isHotSeat && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button type="button" className="vote-btn is-truth" style={{ height: 88 }} onClick={() => storytellerChoose('truth')}>truth</button>
              <button type="button" className="vote-btn is-bluff" style={{ height: 88 }} onClick={() => storytellerChoose('fake')}>bluff</button>
            </div>
          )}
          {phase === 'storyteller-telling' && gameState.players.some((p) => p.id === myWallet) && !(gameState.digDeeper?.used ?? []).length && (
            <button type="button" className="btn btn-ghost" onClick={() => playDigDeeper()}>{(gameState.digDeeper?.lifetime ?? 0) > 0 ? 'crack the glass · 10 tokens' : 'crack the glass · free'}</button>
          )}
          {phase === 'storyteller-telling' && (isHotSeat || isHost) && (
            <button type="button" className="btn btn-degen" onClick={() => storytellerAdvance()}>done</button>
          )}
          {phase === 'storyteller-telling' && <PowerupHand />}
          {phase === 'storyteller-voting' && !isHotSeat && !myVote && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <button type="button" className="vote-btn is-truth" style={{ height: 72 }} onClick={() => castVote('transparent')}>truth</button>
              <button type="button" className="vote-btn is-bluff" style={{ height: 72 }} onClick={() => castVote('fake')}>bluff</button>
            </div>
          )}
          {phase === 'storyteller-voting' && isHost && (
            <button type="button" className="btn btn-degen" onClick={() => lockVotes()}>
              {votesIn >= voterCount ? 'reveal' : 'lock'}
            </button>
          )}
          {phase === 'storyteller-reveal' && (
            <>
              <p className="mono" style={{ textAlign: 'center', fontSize: 13, color: 'var(--acid)', fontVariantNumeric: 'tabular-nums', margin: 0 }}>
                next · {remainingSeconds(gameState.phaseDeadlineAt, 12)}s
              </p>
              {isHost && (
                <button type="button" className="btn btn-degen" onClick={() => storytellerAdvance()}>
                  next
                </button>
              )}
            </>
          )}
        </div>
        {phase !== 'storyteller-reveal' && <ScoreSheet />}
      </div>
    );
  }

  // ── Host Picking Question ───────────────────────────────────
  if (phase === 'host-picking') {
    const questionPool =
      QUESTIONS;

    return (
      <div className="page page--game phase-shell fade-in">
        <Blobs palette="vote" />
        <div>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body">
          {SubjectCard()}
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
        </div>
        <ScoreSheet />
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
      <div className="page page--game phase-shell fade-in">
        <Blobs palette="vote" />
        <div>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body">
          {SubjectCard()}
          <PlayerQuestionVote
            questions={options}
            questionIndices={[]}
            hotSeatPlayerName={player?.name || 'Unknown'}
            isHotSeatPlayer={isHotSeat}
            onTimerEnd={handleVoteEnd}
          />
        </div>
        <ScoreSheet />
      </div>
    );
  }

  // ── Hot-Take: Writing questions ────────────────────────────
  if (isExposer && phase === 'submitting-questions') {
    return (
      <div className="page page--game phase-shell fade-in">
        <Blobs palette="vote" />
        <div>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body">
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
            <QuestionSubmitPhase hotSeatPlayerName={player?.name || 'Unknown'} onTimerEnd={advance} phaseDeadlineAt={gameState.phaseDeadlineAt} dockSlot={setWriteDock} />
          ) : (
            <div className="glass glass-strong" style={{ textAlign: 'center', padding: '28px 18px', borderRadius: 28 }}>
              <p className="display" style={{ fontSize: 17 }}>players are writing questions</p>
              <p style={{ color: 'var(--ink-soft)', fontSize: 13, marginTop: 6 }}>{gameState.submittedQuestions?.length ?? 0}/{writerCount} submitted</p>
            </div>
          )}
        </div>
        {writeDock && <div className="phase-dock">{writeDock}</div>}
        <ScoreSheet />
      </div>
    );
  }

  // ── Hot-Take: Voting on questions ──────────────────────────
  if (isExposer && phase === 'voting-question') {
    return (
      <div className="page page--game phase-shell fade-in">
        <Blobs palette="vote" />
        <div>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body">
          <QuestionVotePhase
            hotSeatPlayerName={player?.name || 'Unknown'}
            onTimerEnd={advance}
            phaseDeadlineAt={gameState.phaseDeadlineAt}
            credits={credits}
          />
        </div>
        <div className="phase-dock">
          <VoterDots
            players={gameState.players}
            votedIds={Object.keys(gameState.questionVotes ?? {})}
            label={questionVoteLabel(
              Object.keys(gameState.questionVotes ?? {}).filter((id) => eligibleQuestionVoters(gameState.players, gameState.currentPlayerInHotSeat, gameState.currentRound ?? 0, gameState.hostWallet, gameState.hostPlays).some((p) => p.id === id)).length,
              eligibleQuestionVoters(gameState.players, gameState.currentPlayerInHotSeat, gameState.currentRound ?? 0, gameState.hostWallet, gameState.hostPlays).length,
            )}
          />
        {gameState.questionVotes?.[myWallet] && gameState.gamePhase === 'voting-question' && remainingSeconds(gameState.phaseDeadlineAt, 0) > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={credits < 10 || highlighting}
              style={{ width: '100%', height: 44, borderRadius: 100 }}
              onClick={() => {
                const id = gameState.questionVotes?.[myWallet];
                if (!id || highlightLock.current) return;
                highlightLock.current = true;
                setHighlighting(true);
                void boostQuestion(id).finally(() => {
                  highlightLock.current = false;
                  setHighlighting(false);
                });
              }}
            >
              boost · +1 vote · 10 tokens
            </button>
        )}
          </div>
        <ScoreSheet />
      </div>
    );
  }

  // ── Hot-Take: Answering ────────────────────────────────────
  if (isExposer && phase === 'answering') {
    return (
      <div className="page page--game phase-shell fade-in">
        <Blobs palette={blobPalette} />
        <div>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body">
          <div className="center-group">
            {SubjectCard()}
            {QuestionCard({ question: gameState.currentQuestion || 'no question selected' })}
            {!isHotSeat && (
              <p className="mono" style={{ textAlign: 'center', color: 'var(--ink-faint)', fontSize: 11, textTransform: 'lowercase' }}>
                listening
              </p>
            )}
          </div>
        </div>
        <div className="phase-dock">
            <ActionDock>
              {(isHotSeat || isHost) && <button className="btn-degen" onClick={advance} style={{ width: '100%' }}>done</button>}
              {isHotSeat && (
                <button type="button" className="btn btn-ghost" onClick={() => { void skipQuestion(); }}>
                  {gameState.skipMode === 'chill' || credits < (gameState.potRaise?.bounty || 10) ? 'Pass · free' : `pass · ${(gameState.potRaise?.bounty || 10)} tokens`}
                </button>
              )}
              <PowerupHand />
            </ActionDock>
          </div>
        <ScoreSheet />
      </div>
    );
  }

  if (phase === 'answering' && !isExposer) {
    return (
      <div className="page page--game phase-shell fade-in">
        <Blobs palette={blobPalette} />
        <div>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body">
          <div className="center-group">
            {SubjectCard()}
            {QuestionCard({ question: gameState.currentQuestion })}
            {!isHotSeat && (
              <p className="mono" style={{ textAlign: 'center', color: 'var(--ink-faint)', fontSize: 11 }}>
                listening
              </p>
            )}
          </div>
        </div>
        <div className="phase-dock" style={{ gap: 10 }}>
          {isHotSeat ? (
            <>
              {(gameState.potRaise?.bounty ?? 0) > 0 && gameState.skipMode !== 'chill' && (
                <p className="mono" style={{ fontSize: 13, textAlign: 'center' }}>coin {gameState.potRaise?.bounty} on the table</p>
              )}
              <button
                type="button"
                className="btn-degen"
                style={{ width: '100%', height: 56 }}
                onClick={() => {
                  if ((gameState.potRaise?.bounty ?? 0) > 0 && gameState.skipMode !== 'chill') void takeOffer();
                  else advance();
                }}
              >
                {(gameState.potRaise?.bounty ?? 0) > 0 && gameState.skipMode !== 'chill'
                  ? `I answered · collect ${gameState.potRaise?.bounty}`
                  : 'Done answering'}
              </button>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <button type="button" className="btn btn-ghost" style={{ height: 48 }} onClick={() => { void skipQuestion(); }}>
                  {gameState.skipMode === 'chill' || credits < (gameState.potRaise?.bounty || 10) ? 'Pass · free' : `pass · ${(gameState.potRaise?.bounty || 10)} tokens`}
                </button>
                <PowerupHand />
              </div>
            </>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {gameState.skipMode !== 'chill' && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ height: 48 }}
                  disabled={credits < 20 || (gameState.potRaise?.raises ?? 0) >= 3 || (gameState.potRaise?.bounty ?? 0) >= 60}
                  onClick={() => { void offerAnswer(20); }}
                >
                  offer 20
                </button>
              )}
              <PowerupHand />
            </div>
          )}
        </div>
        <ScoreSheet />
      </div>
    );
  }

  if (phase === 'cross-exam') {
    const seconds = remainingSeconds(gameState.phaseDeadlineAt, 35);
    return (
      <div className={`page page--game phase-shell fade-in${interruptionActive(gameState.digDeeper?.crackedAt) ? ' is-deeper' : ''}`}>
        <Blobs palette="vote" />
        <div>
          {TopBar()}
          <ModeCue />
        </div>
        <div className="phase-body">
          <div className="center-group">
            {SubjectCard()}
            {QuestionCard({ question: gameState.currentQuestion || gameState.storytellerPrompt || '', crack: true })}
          </div>
        </div>
        <div className="phase-dock">
          <ActionDock>
            <div style={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.12)' }}>
              <span className="mono" style={{ fontSize: 13, color: '#fff' }}>{isHotSeat ? 'answer' : 'grill them'}</span>
              <span className="mono" style={{ fontSize: 13, color: 'var(--acid)', fontVariantNumeric: 'tabular-nums' }}>
                {gameState.digDeeper?.callout ? `${gameState.digDeeper.callout.name} +10s · ` : ''}{seconds}s
              </span>
            </div>
            {gameState.players.some(p => p.id === myWallet) && !(gameState.digDeeper?.used ?? []).length && (
              <SecondaryButton onClick={() => playDigDeeper()}>
                {(gameState.digDeeper?.lifetime ?? 0) > 0 ? 'crack the glass · 10 tokens' : 'crack the glass · free'}
              </SecondaryButton>
            )}
            <PowerupHand />
            {(isHost || isHotSeat) && (
              <button className="btn-degen" onClick={() => endGrilling()} style={{ width: '100%', height: 56 }}>
                vote now
              </button>
            )}
          </ActionDock>
        </div>
        <ScoreSheet />
      </div>
    );
  }

  // ── Classic / Custom / Voting-honesty ─────────────────────
  return (
    <div className="page page--game phase-shell fade-in">
      <Blobs palette={blobPalette} />
      <div>
        {TopBar()}
        <ModeCue />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, width: '100%', flex: 1 }}>

        {SubjectCard()}

        {/* Question */}
        {QuestionCard({ question: gameState.currentQuestion })}

        {/* Pot + Raise row */}
        {staked && !isHost && !isHotSeat && PotRow()}

        {gameState.winningQuestionAuthor && isExposer && gameState.currentQuestion && (
          <p className="mono" style={{ textAlign: 'center', color: 'var(--pink)', fontSize: 12 }}>
            question by {(gameState.players.find(p => p.id === gameState.winningQuestionAuthor)?.name || 'a player').toLowerCase()} · +1 / +10 tokens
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

            {isHotSeat && hostPlays && HotSeatWaiting()}

            {isDev && isTestMode && (
              <button
                onClick={testAutoVote}
                className="mono"
                style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', background: 'none', border: '1px dashed rgba(255,255,255,0.2)', borderRadius: 100, cursor: 'pointer', padding: '8px 0', width: '100%', textTransform: 'uppercase', letterSpacing: '0.08em' }}
              >
                dev · simulate votes
              </button>
            )}
          </div>
          ) : isHotSeat ? (
          /* === HOT SEAT PLAYER VIEW === */
          HotSeatWaiting()
        ) : null}

        <ScoreSheet />
      </div>
      <div className="phase-dock">
        <VoterDots
          players={gameState.players}
          votedIds={Object.keys(gameState.votes ?? {})}
          label={`${votesIn}/${voterCount} voted`}
        />
        {!isHotSeat && VoteButtons()}
        {isHost && (
          <button className="btn-degen" onClick={() => lockVotes()} disabled={!canLockVotes(votesIn, remainingSeconds(gameState.phaseDeadlineAt, 1) <= 0) && !isDev} style={{ width: '100%', height: 56 }}>
            {allVotesIn ? 'next' : 'lock'}
          </button>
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

    </div>
  );
};
