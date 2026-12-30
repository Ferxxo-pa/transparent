import React, { useEffect, useState } from 'react';
import type { GameState } from '../types/game';
import type { PowerupCard } from '../lib/week1';
import { tapFeedback } from '../utils/feedback';

export const CirculationReveal: React.FC<{ game: GameState }> = ({ game }) => {
  const draws = game.powerupState?.draws ?? [];
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const draw = draws[index];
  const cards = [
    ...Object.values(game.powerupState?.archive ?? {}).flat(),
    ...Object.values(game.powerupState?.hands ?? {}).flat(),
  ] as PowerupCard[];
  const card = cards.find((c) => c.id === draw?.cardId);
  const from = game.players.find((p) => p.id === draw?.from)?.name || 'a player';
  const to = game.players.find((p) => p.id === draw?.to)?.name || 'a player';
  const label = card ? (card.kind === 'double' ? 'DOUBLE IT' : card.kind === 'crack' ? 'CRACK THE GLASS' : 'REVERSE') : 'CARD';

  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Date.now() - started), 50);
    return () => window.clearInterval(timer);
  }, [index]);

  useEffect(() => {
    if (elapsed < 3000) return;
    if (index + 1 < draws.length) {
      setIndex(index + 1);
      setElapsed(0);
    }
  }, [elapsed, index, draws.length]);

  useEffect(() => {
    if (elapsed >= 2000 && elapsed < 2100) tapFeedback();
  }, [elapsed]);

  if (!draw) return null;
  const names = game.players.filter((p) => p.id !== draw.from).map((p) => p.name || 'player');
  const cycle = names[Math.floor(elapsed / 160) % Math.max(names.length, 1)] ?? to;

  return (
    <div className="reveal-night">
      <div className={`reveal-card${elapsed >= 400 ? ' is-spin' : ''}`}>
        <span className="card-serial">#{card?.serial ?? '0000'}</span>
        <span className="display">{label}</span>
      </div>
      {elapsed >= 400 && elapsed < 1200 && <p className="reveal-cycle">{cycle}</p>}
      {elapsed >= 1200 && (
        <div className="reveal-copy">
          <p className="mono">{label} · #{card?.serial ?? '0000'}</p>
          <p>{from}</p>
          <p>passed it to</p>
          <p className="reveal-to">{to.toUpperCase()}</p>
          <p className="mono">{card?.gamesPlayed ?? 0} games · {card?.tablesPlayed ?? 0} tables</p>
        </div>
      )}
      {draws.length > 1 && elapsed >= 2000 && (
        <p className="mono">{draws.length} cards passed</p>
      )}
    </div>
  );
};
