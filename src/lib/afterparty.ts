import type { GameState } from '../types/game';
import { resolvedRoundCount } from './gameDesign.ts';

export interface AfterpartyRecap {
  night: string;
  place: string;
  players: number;
  rounds: number;
  bestLiar: string;
  mostTrusted: string;
  biggestBluff: string;
  mostCalledOut: string;
}

function nameOf(game: GameState, id: string | undefined, showNames: boolean): string {
  if (!showNames || !id) return 'a player';
  return (game.players.find((p) => p.id === id)?.name || 'a player').toLowerCase();
}

function topBy(game: GameState, score: (id: string) => number): string | undefined {
  return [...game.players]
    .map((p) => ({ id: p.id, n: score(p.id) }))
    .sort((a, b) => b.n - a.n)[0]?.id;
}

export function buildAfterparty(game: GameState, showNames: boolean, now = new Date()): AfterpartyRecap {
  const night = now.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase() + ' NIGHT';
  const rounds = resolvedRoundCount(game.numQuestions, game.players.length);
  const scores = game.scores ?? {};
  return {
    night,
    place: 'the table',
    players: game.players.length,
    rounds,
    bestLiar: nameOf(game, topBy(game, (id) => scores[id]?.fake ?? 0), showNames),
    mostTrusted: nameOf(game, topBy(game, (id) => scores[id]?.transparent ?? 0), showNames),
    biggestBluff: nameOf(game, topBy(game, (id) => scores[id]?.fakeRounds ?? scores[id]?.fake ?? 0), showNames),
    mostCalledOut: nameOf(game, topBy(game, (id) => scores[id]?.fake ?? 0), showNames),
  };
}

export function afterpartyLine(recap: AfterpartyRecap): string {
  return `${recap.night} · ${recap.place} · ${recap.players} players · ${recap.rounds} rounds · Best liar ${recap.bestLiar} · Most trusted ${recap.mostTrusted} · Biggest bluff ${recap.biggestBluff} · Most called out ${recap.mostCalledOut}`;
}
