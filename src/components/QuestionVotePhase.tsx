import React, { useState, useEffect, useCallback } from 'react';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { remainingSeconds } from '../lib/sharedRound';

interface Props {
  hotSeatPlayerName: string;
  onTimerEnd: () => void;
  phaseDeadlineAt?: string | null;
  credits?: number;
  onHighlight?: (questionId: string) => Promise<void>;
}

export const QuestionVotePhase: React.FC<Props> = ({ hotSeatPlayerName, onTimerEnd, phaseDeadlineAt }) => {
  const { gameState, voteForQuestion } = useGame();
  const { publicKey } = usePrivyWallet();
  const [timeLeft, setTimeLeft] = useState(() => remainingSeconds(phaseDeadlineAt, 15));
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [voteError, setVoteError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);

  const myWallet = publicKey?.toBase58() ?? '';
  const confirmedId = gameState?.questionVotes?.[myWallet] ?? null;
  const confirmed = Boolean(confirmedId);
  const sending = pendingId !== null && !confirmed;

  useEffect(() => {
    const sync = () => setTimeLeft(remainingSeconds(phaseDeadlineAt, 15));
    sync();
    const id = setInterval(sync, 250);
    return () => clearInterval(id);
  }, [phaseDeadlineAt]);

  useEffect(() => {
    if (timeLeft <= 0 && !revealed) {
      setRevealed(true);
      const t = setTimeout(onTimerEnd, 2000);
      return () => clearTimeout(t);
    }
  }, [timeLeft, revealed, onTimerEnd]);

  const vote = useCallback(async (id: string) => {
    if (confirmed || sending || revealed || timeLeft <= 0) return;
    setPendingId(id);
    setVoteError(null);
    const ok = await voteForQuestion(id);
    if (!ok) {
      setPendingId(null);
      setVoteError('vote failed. tap again to retry.');
    }
  }, [confirmed, sending, revealed, timeLeft, voteForQuestion]);

  const questions = gameState?.submittedQuestions ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <p className="display" style={{ fontSize: 28, lineHeight: '32px', margin: 0 }}>
            what should we ask <span className="italic-serif" style={{ color: 'var(--pink)', fontWeight: 400 }}>{hotSeatPlayerName.toLowerCase()}</span>?
          </p>
          <p style={{ fontSize: 14, lineHeight: '20px', color: 'rgba(255,255,255,0.78)', margin: '8px 0 0' }}>tap a question to vote</p>
        </div>
        <span className="mono" style={{ fontSize: 24, fontVariantNumeric: 'tabular-nums', color: timeLeft <= 5 ? 'var(--coral)' : 'var(--acid)' }}>
          {timeLeft}s
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {questions.map((q) => {
          const mine = confirmedId === q.id || pendingId === q.id;
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => { void vote(q.id); }}
              disabled={(confirmed || sending) && !revealed}
              style={{
                textAlign: 'left',
                padding: 16,
                borderRadius: 16,
                border: mine ? '1.5px solid var(--acid)' : '1.5px solid var(--glass-stroke)',
                boxShadow: mine && confirmed ? 'inset 0 0 0 1px var(--acid)' : 'none',
                background: mine ? 'rgba(196,255,60,0.08)' : 'var(--glass-bg)',
                cursor: confirmed || sending ? 'default' : 'pointer',
                width: '100%',
              }}
            >
              <p style={{ color: 'var(--ink)', fontSize: 17, lineHeight: '24px', fontWeight: 500, margin: 0 }}>{q.text}</p>
              {q.votes > 0 && (
                <p className="mono" style={{ fontSize: 13, lineHeight: '18px', color: 'rgba(255,255,255,0.78)', margin: '8px 0 0' }}>
                  {q.votes} vote{q.votes === 1 ? '' : 's'}
                </p>
              )}
            </button>
          );
        })}
        {questions.length === 0 && (
          <p style={{ textAlign: 'center', color: 'rgba(255,255,255,0.78)', fontSize: 14 }}>no questions submitted</p>
        )}
      </div>

      {sending && <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.78)' }}>sending...</p>}
      {confirmed && !revealed && <p className="mono" style={{ fontSize: 13, color: 'var(--acid)' }}>✓ your vote</p>}
      {voteError && <p role="alert" style={{ fontSize: 13, color: 'var(--coral)' }}>{voteError}</p>}
    </div>
  );
};
