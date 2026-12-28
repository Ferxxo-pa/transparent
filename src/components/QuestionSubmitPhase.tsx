import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useGame } from '../contexts/GameContext';
import { remainingSeconds } from '../lib/sharedRound';
import { eligibleWriterCount } from '../lib/gameDesign';

interface Props {
  hotSeatPlayerName: string;
  onTimerEnd: () => void;
  phaseDeadlineAt?: string | null;
  dockSlot?: (node: React.ReactNode) => void;
}

export const QuestionSubmitPhase: React.FC<Props> = ({ hotSeatPlayerName, onTimerEnd, phaseDeadlineAt, dockSlot }) => {
  const { gameState, submitQuestion } = useGame();
  const [question, setQuestion] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [timeLeft, setTimeLeft] = useState(() => remainingSeconds(phaseDeadlineAt, 45));

  const handleSubmit = useCallback(async () => {
    if (!question.trim() || submitted) return;
    await submitQuestion(question.trim());
    setSubmitted(true);
  }, [question, submitted, submitQuestion]);

  useEffect(() => {
    const sync = () => setTimeLeft(remainingSeconds(phaseDeadlineAt, 30));
    sync();
    const id = setInterval(sync, 250);
    return () => clearInterval(id);
  }, [phaseDeadlineAt]);

  useEffect(() => {
    if (timeLeft <= 0) {
      if (!submitted && question.trim()) void handleSubmit();
      onTimerEnd();
    }
  }, [timeLeft, submitted, question, handleSubmit, onTimerEnd]);

  const submitRef = useRef(handleSubmit);
  submitRef.current = handleSubmit;
  useEffect(() => {
    if (!dockSlot) return;
    if (submitted) {
      dockSlot(null);
      return () => dockSlot(null);
    }
    dockSlot(
      <button
        type="button"
        className="btn btn-degen"
        style={{ width: '100%', height: 56, borderRadius: 28 }}
        onClick={() => { void submitRef.current(); }}
        disabled={!question.trim()}
      >
        Submit
      </button>,
    );
    return () => dockSlot(null);
  }, [dockSlot, submitted, question]);

  const submittedCount = gameState?.submittedQuestions?.length ?? 0;
  const total = Math.max(eligibleWriterCount(gameState?.players ?? [], gameState?.currentPlayerInHotSeat), 1);

  if (submitted) {
    return (
      <div style={{ textAlign: 'center', padding: '12px 0' }}>
        <p style={{ fontWeight: 700, fontSize: 18, color: 'var(--acid)' }}>submitted</p>
        <p style={{ color: 'rgba(255,255,255,0.78)', fontSize: 14, marginTop: 6 }}>{submittedCount}/{total} in</p>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <p className="display" style={{ fontSize: 28, lineHeight: '32px', margin: 0 }}>
          ask <span className="italic-serif" style={{ color: 'var(--pink)', fontWeight: 400 }}>{hotSeatPlayerName.toLowerCase()}</span> a question
        </p>
        <span className="mono" style={{ fontSize: 24, fontVariantNumeric: 'tabular-nums', color: 'var(--acid)' }}>{timeLeft}s</span>
      </div>
      <textarea
        className="textarea"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
        placeholder={`Ask ${hotSeatPlayerName} something they won't want to answer…`}
        maxLength={200}
        rows={5}
        style={{ minHeight: 144 }}
        autoFocus
      />
      <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.78)' }}>{question.length}/200</span>
    </div>
  );
};
