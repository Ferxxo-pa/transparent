import React, { useEffect } from 'react';
import type { GameState } from '../types/game';
import { remainingSeconds } from '../lib/sharedRound';
import { Blobs } from './Blobs';
import { StandingsCard } from './GameChrome';
import { ConfettiBurst, RoleFlip, SpotlightCard, VoterDots } from './StageBits';
import { revealFeedback, successFeedback, tapFeedback } from '../utils/feedback';

export const LiarRound: React.FC<{
  gameState: GameState;
  myWallet: string;
  isHost: boolean;
  round: number;
  total: number;
  onVote: (target: string) => void;
  onAdvance: () => void;
  topBar: React.ReactNode;
  scoreSheet: React.ReactNode;
}> = ({ gameState, myWallet, isHost, round, total, onVote, onAdvance, topBar, scoreSheet }) => {
  const phase = gameState.gamePhase;
  const seconds = remainingSeconds(gameState.phaseDeadlineAt, 0);
  const votes = gameState.liarVotes ?? {};
  const myVote = votes[myWallet];
  const seated = gameState.players;
  const voted = Object.keys(votes).length;
  const liarName = (seated.find((p) => p.id === gameState.liarWallet)?.name || 'someone').toLowerCase();
  const caught = Object.values(votes).filter((target) => target === gameState.liarWallet).length;
  const voters = Object.keys(votes).length;
  const fooled = voters > 0 && caught < voters / 2;
  const finalRound = round >= total;
  useEffect(() => {
    if (phase !== 'liar-reveal') return;
    if ((gameState.liarIsMe && fooled) || (!gameState.liarIsMe && myVote === gameState.liarWallet)) successFeedback();
    else revealFeedback();
  }, [phase, gameState.liarIsMe, fooled, myVote, gameState.liarWallet]);

  return (
    <div className="page page--game phase-shell fade-in">
      <Blobs palette="story" />
      <ConfettiBurst active={phase === 'liar-reveal' && ((Boolean(gameState.liarIsMe) && fooled) || (!gameState.liarIsMe && myVote === gameState.liarWallet))} />
      <div>{topBar}</div>
      <div className="phase-body">
        <div className="center-group" style={{ alignItems: 'center', textAlign: 'center' }}>
          {phase === 'liar-discuss' && (
            <>
              <SpotlightCard accent="#ff8a4a" chip="liar">
                <RoleFlip liar={Boolean(gameState.liarIsMe)} />
                <p className="display" style={{ fontSize: 30, lineHeight: '36px', margin: '14px 0 0' }}>
                  {gameState.currentQuestion}
                </p>
              </SpotlightCard>
            </>
          )}
          {phase === 'liar-vote' && (
            <>
              <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <p className="display" style={{ fontSize: 28, margin: 0 }}>who lied?</p>
                <span className="mono" style={{ fontSize: 24, fontVariantNumeric: 'tabular-nums', color: 'var(--acid)' }}>{seconds}s</span>
              </div>
              <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.78)', margin: 0 }}>{voted}/{seated.length} voted</p>
              <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {seated.filter((p) => p.id !== myWallet).map((p) => {
                  const mine = myVote === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="question-card"
                      disabled={Boolean(myVote)}
                      onClick={() => { tapFeedback(); onVote(p.id); }}
                      style={{
                        width: '100%',
                        minHeight: 52,
                        borderRadius: 16,
                        border: mine ? '1.5px solid var(--acid)' : '1px solid rgba(255,255,255,0.16)',
                        background: 'rgba(255,255,255,0.08)',
                        color: '#fff',
                        fontSize: 17,
                        fontWeight: 700,
                        textAlign: 'left',
                        padding: '0 16px',
                      }}
                    >
                      {(p.name || 'player').toLowerCase()}{mine ? ' · ✓ your vote' : ''}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {phase === 'liar-reveal' && (
            <>
              <div style={{ fontSize: 56 }}>{fooled ? '🤥' : '🕵️'}</div>
              <p className="display" style={{ fontSize: 32, lineHeight: '38px', margin: 0 }}>
                {fooled ? `${liarName} fooled the room!` : `${liarName} was the liar!`}
              </p>
              <p className="mono" style={{ fontSize: 14, color: 'rgba(255,255,255,0.78)', margin: 0 }}>
                {caught}/{Math.max(voters, 1)} caught them
              </p>
              <StandingsCard
                players={seated}
                scores={gameState.scores}
                deltas={gameState.lastRoundDeltas}
                myWallet={myWallet}
              />
            </>
          )}
        </div>
      </div>
      <div className="phase-dock">
        {phase === 'liar-vote' && (
          <VoterDots players={seated} votedIds={Object.keys(votes)} label={`${voted}/${seated.length} voted`} />
        )}
        {phase === 'liar-discuss' && (
          <div style={{ height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.12)' }}>
            <span className="mono" style={{ fontSize: 13 }}>table talk</span>
            <span className="mono" style={{ fontSize: 13, color: 'var(--acid)', fontVariantNumeric: 'tabular-nums' }}>{seconds}s</span>
          </div>
        )}
        {phase === 'liar-discuss' && isHost && (
          <button type="button" className="btn btn-degen cta-breathe" onClick={onAdvance}>vote now</button>
        )}
        {phase === 'liar-reveal' && (
          <>
            <p className="mono" style={{ textAlign: 'center', fontSize: 13, color: 'var(--acid)', fontVariantNumeric: 'tabular-nums', margin: 0 }}>
              {finalRound ? 'results' : 'next'} · {seconds}s
            </p>
            {isHost && (
              <button type="button" className="btn btn-degen" onClick={onAdvance}>
                {finalRound ? 'see results' : 'next'}
              </button>
            )}
          </>
        )}
      </div>
      {scoreSheet}
    </div>
  );
};
