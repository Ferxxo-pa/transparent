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
  const ranked = [...game.players].sort((a, b) => (scores[b.id]?.points ?? 0) - (scores[a.id]?.points ?? 0));
  const top = ranked[0];
  const topPoints = top ? (scores[top.id]?.points ?? 0) : 0;
  const tied = ranked.filter((p) => (scores[p.id]?.points ?? 0) === topPoints).length > 1;
  const winnerName = !top || topPoints <= 0 || tied
    ? (tied && topPoints > 0 ? "it's a tie" : 'no winner')
    : (consented.includes(top.id) ? (top.name || 'a player').toLowerCase() : 'a player');
  const plays = game.powerupState?.plays ?? [];
  const draws = game.powerupState?.draws ?? [];
  return {
    winner: winnerName,
    night: `${now.toLocaleDateString('en-US', { weekday: 'long' })} night`,
    players: game.players.length,
    rounds: resolvedRoundCount(game.numQuestions, game.players.length),
    reversals: plays.filter((p) => p.kind === 'reverse').length,
    biggestPot: game.powerupState?.biggestPot ?? 0,
    bluffs: Object.values(scores).reduce((sum, s) => sum + (s.fake ?? 0), 0),
    cardsPassed: draws.length,
  };
}

export function afterpartyLine(recap: AfterpartyRecap): string {
  return `${recap.winner} wins. ${recap.night} · ${recap.players} players · ${recap.rounds} rounds · ${recap.reversals} reversals · Biggest pot ${recap.biggestPot} · Successful bluffs ${recap.bluffs} · Cards passed ${recap.cardsPassed}`;
}
