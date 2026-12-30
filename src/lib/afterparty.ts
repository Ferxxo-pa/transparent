import type { GameState } from '../types/game';
import { resolvedRoundCount } from './gameDesign.ts';

export interface AfterpartyRecap {
  winner: string;
  night: string;
  players: number;
  rounds: number;
  reversals: number;
  biggestPot: number;
  bluffs: number;
  cardsPassed: number;
}

export function buildAfterparty(game: GameState, consented: string[], now = new Date()): AfterpartyRecap {
  const scores = game.scores ?? {};
  const honesty = (id: string) => {
    const s = scores[id];
    const total = (s?.transparent ?? 0) + (s?.fake ?? 0);
    return total ? (s?.transparent ?? 0) / total : 0;
  };
  const ordered = [...game.players].sort((a, b) => ((scores[b.id]?.points ?? 0) - (scores[a.id]?.points ?? 0)) || (honesty(b.id) - honesty(a.id)));
  const lead = ordered[0];
  const leadPoints = lead ? (scores[lead.id]?.points ?? 0) : 0;
  const tiedLead = ordered.filter((p) => (scores[p.id]?.points ?? 0) === leadPoints && honesty(p.id) === honesty(lead?.id ?? '')).length > 1;
  const winnerName = !lead || leadPoints <= 0
    ? 'no winner'
    : tiedLead
      ? "it's a tie"
      : (consented.includes(lead.id) ? (lead.name || 'a player').toLowerCase() : 'a player');
  const plays = game.powerupState?.plays ?? [];
  const draws = game.powerupState?.draws ?? [];
  return {
    winner: winnerName,
    night: `${now.toLocaleDateString('en-US', { weekday: 'long' })} night`,
    players: game.players.length,
    rounds: resolvedRoundCount(game.numQuestions, game.players.length),
    reversals: plays.filter((p) => p.kind === 'reverse').length,
    biggestPot: Math.max(game.powerupState?.biggestPot ?? 0, game.potRaise?.bounty ?? 0),
    bluffs: Object.values(scores).reduce((sum, s) => sum + (s.fakeRounds ?? 0), 0),
    cardsPassed: draws.length,
  };
}

export function afterpartyHeadline(recap: AfterpartyRecap): string {
  if (recap.winner === 'no winner') return 'no winner';
  if (recap.winner === "it's a tie") return "it's a tie";
  return `${recap.winner} wins.`;
}

export function afterpartyLine(recap: AfterpartyRecap): string {
  return `${afterpartyHeadline(recap)} ${recap.night} · ${recap.players} players · ${recap.rounds} rounds · ${recap.reversals} reversals · Biggest pot ${recap.biggestPot} · Successful bluffs ${recap.bluffs} · Cards passed ${recap.cardsPassed}`;
}
