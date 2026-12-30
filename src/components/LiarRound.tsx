import React, { useEffect, useRef, useState } from 'react';
import type { GameState } from '../types/game';
import { PowerupHand } from './PowerupHand';
import { PHASE_SECONDS, interruptionActive, remainingSeconds } from '../lib/sharedRound';
import { Blobs } from './Blobs';
import { StandingsCard } from './GameChrome';
import { PromptStage, RoleGlass, SpotlightCard, VoterDots } from './StageBits';
import { revealFeedback, successFeedback, tapFeedback } from '../utils/feedback';

export const LiarRound: React.FC<{
  gameState: GameState;
  myWallet: string;
  isHost: boolean;
  round: number;
  total: number;
  onVote: (target: string) => void;
  onAdvance: () => void;
  onCrack: () => void;
  topBar: React.ReactNode;
  scoreSheet: React.ReactNode;
}> = ({ gameState, myWallet, isHost, round, total, onVote, onAdvance, onCrack, topBar, scoreSheet }) => {
  const [beat, setBeat] = useState(0);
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
  const payoff = useRef({ liarIsMe: gameState.liarIsMe, fooled, myVote, liarWallet: gameState.liarWallet });
  payoff.current = { liarIsMe: gameState.liarIsMe, fooled, myVote, liarWallet: gameState.liarWallet };
  const revealStart = useRef<number | null>(null);
  const revealDeadline = useRef(gameState.phaseDeadlineAt);
  revealDeadline.current = gameState.phaseDeadlineAt;
  useEffect(() => {
    if (phase !== 'liar-reveal') {
      revealStart.current = null;
      setBeat(0);
      return;
    }
    const duration = (PHASE_SECONDS['liar-reveal'] ?? 12) * 1000;
    let paid = false;
    const sync = () => {
      const end = revealDeadline.current ? Date.parse(revealDeadline.current) : NaN;
      const remaining = end - Date.now();
      const shared = Number.isFinite(end) && remaining > duration - 1500 && remaining <= duration + 500;
      if (revealStart.current == null) revealStart.current = shared ? end - duration : Date.now();
      else if (shared) revealStart.current = Math.min(revealStart.current, end - duration);
      const elapsed = Date.now() - revealStart.current;
      const next = elapsed >= 1700 ? 3 : elapsed >= 1150 ? 2 : elapsed >= 900 ? 1 : 0;
      setBeat((prev) => Math.max(prev, next));
      if (elapsed >= 1450 && !paid) {
        paid = true;
        const now = payoff.current;
        if ((now.liarIsMe && now.fooled) || (!now.liarIsMe && now.myVote === now.liarWallet)) successFeedback();
        else revealFeedback();
      }
    };
    sync();
    const id = window.setInterval(sync, 80);
    return () => window.clearInterval(id);
  }, [phase]);

  const deeper = interruptionActive(gameState.digDeeper?.crackedAt);

  return (
    <div className={`page page--game phase-shell fade-in${deeper ? ' is-deeper' : ''}`}>
      <Blobs palette="story" />
      <div>{topBar}</div>
      <div className="phase-body">
        <div className="center-group" style={{ alignItems: 'center', textAlign: 'center' }}>
          {phase === 'liar-discuss' && (
            <>
              <SpotlightCard accent="#ff8a4a">
                <PromptStage followUp={gameState.digDeeper?.prompt} crackedAt={gameState.digDeeper?.crackedAt}>
                  <p className="display" style={{ fontSize: 30, lineHeight: '36px', margin: 0 }}>
                    {gameState.currentQuestion}
                  </p>
                  <hr className="role-hairline" />
                  <RoleGlass liar={gameState.liarIsMe ?? null} />
                </PromptStage>
              </SpotlightCard>
            </>
          )}
          {phase === 'liar-vote' && (
            <>
              <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <p className="display" style={{ fontSize: 28, margin: 0 }}>who lied?</p>
                <span className="mono" style={{ fontSize: 24, fontVariantNumeric: 'tabular-nums', color: 'var(--acid)' }}>{seconds}s</span>
              </div>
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
            <DoubleExposure
              beat={beat}
              votes={votes}
              players={seated}
              liarName={liarName}
              caught={caught}
              voters={voters}
              fooled={fooled}
              scores={gameState.scores}
              deltas={gameState.lastRoundDeltas}
              myWallet={myWallet}
            />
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
        {phase === 'liar-discuss' && gameState.players.some((p) => p.id === myWallet) && !(gameState.digDeeper?.used ?? []).length && (
          <button type="button" className="btn btn-ghost" onClick={() => onCrack()}>{(gameState.digDeeper?.lifetime ?? 0) > 0 ? 'crack the glass · 10 tokens' : 'crack the glass · free'}</button>
        )}
        {phase === 'liar-discuss' && isHost && (
          <button type="button" className="btn btn-degen" onClick={onAdvance}>vote now</button>
        )}
        {phase === 'liar-discuss' && <PowerupHand />}
        {phase === 'liar-reveal' && beat >= 3 && (
          <>
            <p className="mono" style={{ textAlign: 'center', fontSize: 13, color: 'var(--acid)', fontVariantNumeric: 'tabular-nums', margin: '0 0 12px' }}>
              {finalRound ? 'results' : 'next'} · {seconds}s
            </p>
            {isHost && (
              <button type="button" className="btn btn-degen" style={{ height: 56 }} onClick={onAdvance}>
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

const DoubleExposure: React.FC<{
  beat: number;
  votes: Record<string, string>;
  players: { id: string; name?: string }[];
  liarName: string;
  caught: number;
  voters: number;
  fooled: boolean;
  scores: GameState['scores'];
  deltas: GameState['lastRoundDeltas'];
  myWallet: string;
}> = ({ beat, votes, players, liarName, caught, voters, fooled, scores, deltas, myWallet }) => {
  const counts = new Map<string, number>();
  for (const target of Object.values(votes)) counts.set(target, (counts.get(target) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  const tied = Boolean(top && ranked[1] && ranked[1][1] === top[1]);
  const accused = top ? (players.find((p) => p.id === top[0])?.name || 'someone').toLowerCase() : '';
  const showLiar = beat >= 2;
  const name = showLiar ? liarName : accused;
  const kicker = voters === 0
    ? 'no votes cast.'
    : tied && !showLiar
      ? 'the room was split.'
      : showLiar
        ? (fooled ? 'the liar was' : 'caught.')
        : 'the table chose';
  return (
    <div className={`reveal-stage${beat === 1 ? ' is-exit' : ''}${beat === 2 ? ' is-enter' : ''}`}>
      <p className="reveal-kicker">{kicker}</p>
      {name ? <p className={`display reveal-name${name.length > 8 ? ' is-long' : ''}`}>{name}.</p> : null}
      {beat >= 3 && (
        <>
          <p className="reveal-summary">
            {voters <= 0 ? 'no votes cast.' : `${caught}/${voters} caught them`}
          </p>
          <div style={{ width: '100%', marginTop: 28 }}>
            <StandingsCard players={players.map((p) => ({ id: p.id, name: p.name || 'player', balance: 0 }))} scores={scores} deltas={deltas} myWallet={myWallet} />
          </div>
        </>
      )}
    </div>
  );
};
