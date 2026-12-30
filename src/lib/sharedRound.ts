import type { ClassicSubMode, GamePhase, GameState, PlayerScore, QuestionMode } from '../types/game';
import { questionText, type SpiceSetting } from './spice';
import type { GameRow, QuestionSubmissionRow, VoteRow } from './supabase';

const E2E = typeof import.meta !== 'undefined' && (import.meta as { env?: { VITE_E2E_AUTH?: string } }).env?.VITE_E2E_AUTH === 'true';

export const PHASE_SECONDS: Record<string, number> = E2E
  ? {
      'submitting-questions': 6,
      'voting-question': 5,
      'storyteller-prep': 4,
      'storyteller-telling': 6,
      'storyteller-reveal': 2,
      'cross-exam': 10,
      'voting-honesty': 5,
      'storyteller-voting': 5,
      'liar-discuss': 12,
      'liar-vote': 12,
      'liar-reveal': 10,
    }
  : {
      'submitting-questions': 45,
      'voting-question': 25,
      'storyteller-prep': 20,
      'storyteller-telling': 60,
      'storyteller-reveal': 12,
      'cross-exam': 35,
      'voting-honesty': 25,
      'storyteller-voting': 25,
      'liar-discuss': 60,
      'liar-vote': 15,
      'liar-reveal': 12,
    };

export function phaseDeadlineIso(phase?: string | null, extraSeconds = 0): string | null {
  const secs = phase ? PHASE_SECONDS[phase] : undefined;
  if (!secs) return null;
  return new Date(Date.now() + (secs + extraSeconds) * 1000).toISOString();
}

export function crackEpoch(crackedAt?: number | string | null): number | null {
  if (crackedAt == null || crackedAt === '') return null;
  if (typeof crackedAt === 'number') return crackedAt;
  const parsed = Date.parse(crackedAt);
  return Number.isFinite(parsed) ? parsed : null;
}

export function interruptionActive(crackedAt?: number | string | null, now = Date.now()): boolean {
  const at = crackEpoch(crackedAt);
  return Boolean(at && now - at < 10_000);
}

export function interruptionDeadline(crackedAt?: number | string | null): string | null {
  const at = crackEpoch(crackedAt);
  if (!at) return null;
  return new Date(at + 10_000).toISOString();
}

export function remainingSeconds(deadline?: string | null, fallback = 0): number {
  if (!deadline) return fallback;
  const ms = Date.parse(deadline) - Date.now();
  if (!Number.isFinite(ms)) return fallback;
  return Math.max(0, Math.ceil(ms / 1000));
}

export type RoundMode = 'classic' | 'exposer' | 'storyteller' | 'liar';

export function activeRoundMode(
  questionMode: QuestionMode,
  currentRoundMode?: RoundMode | null,
): RoundMode {
  if (questionMode === 'free-for-all') return currentRoundMode ?? 'classic';
  if (questionMode === 'exposer' || questionMode === 'storyteller' || questionMode === 'liar') return questionMode;
  return 'classic';
}

export function pickRoundMode(): RoundMode {
  const modes: RoundMode[] = ['classic', 'exposer', 'storyteller', 'liar'];
  return modes[Math.floor(Math.random() * modes.length)]!;
}

export function questionFromGameRow(game: GameRow, prev: GameState): string {
  if (game.current_question_text) return game.current_question_text;
  const mode = activeRoundMode(
    (game.question_mode as QuestionMode) || prev.questionMode,
    (game.current_round_mode as RoundMode | null) ?? prev.currentRoundMode,
  );
  if (mode === 'storyteller' || mode === 'liar') {
    return game.storyteller_prompt || game.current_question_text || prev.storytellerPrompt || prev.currentQuestion || '';
  }
  if (mode === 'exposer') {
    return prev.currentQuestion || '';
  }
  return questionText(game.current_question_index);
}

export function mapQuestions(rows: QuestionSubmissionRow[]): GameState['submittedQuestions'] {
  return rows.map((q) => ({
    id: q.id,
    text: q.question_text,
    submitterId: q.submitter_wallet,
    votes: q.votes,
  }));
}

export function scoresFromVotes(
  votes: VoteRow[],
  history: Record<string, string> | null | undefined,
  players: { id: string }[],
): Record<string, PlayerScore> {
  const scores: Record<string, PlayerScore> = {};
  const rounds = [...new Set(votes.map((v) => v.round))].sort((a, b) => a - b);
  for (const round of rounds) {
    const hotSeatWallet = history?.[String(round)] ?? players[round % Math.max(players.length, 1)]?.id;
    if (!hotSeatWallet) continue;
    const roundVotes = votes.filter((v) => v.round === round);
    const transparent = roundVotes.filter((v) => v.vote === 'transparent').length;
    const fake = roundVotes.filter((v) => v.vote === 'fake').length;
    const existing = scores[hotSeatWallet] ?? { transparent: 0, fake: 0, rounds: 0 };
    scores[hotSeatWallet] = {
      transparent: existing.transparent + transparent,
      fake: existing.fake + fake,
      rounds: existing.rounds + 1,
    };
  }
  return scores;
}

export function applyScoreOnce(
  scores: Record<string, PlayerScore>,
  hotSeatWallet: string,
  votes: VoteRow[],
  round: number,
): Record<string, PlayerScore> {
  const existing = scores[hotSeatWallet] ?? { transparent: 0, fake: 0, rounds: 0 };
  if ((existing.rounds ?? 0) >= round + 1) return scores;
  const transparent = votes.filter((v) => v.vote === 'transparent').length;
  const fake = votes.filter((v) => v.vote === 'fake').length;
  return {
    ...scores,
    [hotSeatWallet]: {
      transparent: existing.transparent + transparent,
      fake: existing.fake + fake,
      rounds: round + 1,
    },
  };
}

export function sharedFieldsFromRow(game: GameRow, prev: GameState): Partial<GameState> {
  const matchPatch = game.match_id ? { matchId: game.match_id } : {};
  const roundChanged = (game.current_round ?? 0) !== (prev.currentRound ?? 0);
  const playerChanged = game.current_hot_seat_player !== prev.currentPlayerInHotSeat;
  const reveal = game.game_phase === 'storyteller-reveal';
  return {
    ...matchPatch,
    gameStatus: game.status === 'cancelled' ? 'cancelled' : game.status,
    questionMode: game.question_mode === 'hot-take' ? 'exposer' : game.question_mode === 'custom' ? 'free-for-all' : ((game.question_mode as GameState['questionMode']) || prev.questionMode),
    spice: game.spice === 'spicy' ? 'spicy' : (game.spice === 'mild' ? 'mild' : prev.spice),
    currentQuestion: questionFromGameRow(game, prev),
    currentPlayerInHotSeat: game.current_hot_seat_player ?? (game.status === 'playing' ? prev.currentPlayerInHotSeat : game.current_hot_seat_player),
    gamePhase: (game.game_phase as GamePhase) || prev.gamePhase,
    currentRound: game.current_round ?? prev.currentRound,
    questionOptions: game.question_options ?? prev.questionOptions,
    questionPickVotes: game.question_pick_votes ?? prev.questionPickVotes,
    currentRoundMode: (game.current_round_mode as RoundMode | null) ?? prev.currentRoundMode,
    storytellerPrompt: game.storyteller_prompt ?? prev.storytellerPrompt,
    classicSubMode: (game.classic_sub_mode as ClassicSubMode | null) ?? prev.classicSubMode,
    phaseDeadlineAt: game.phase_deadline_at ?? prev.phaseDeadlineAt,
    usedQuestionIndices: game.used_question_indices ?? prev.usedQuestionIndices,
    hotSeatHistory: game.hot_seat_history ?? prev.hotSeatHistory,
    stakeVotes: (game.stake_votes as GameState['stakeVotes']) ?? prev.stakeVotes,
    scores: (game.scores as Record<string, PlayerScore> | null) ?? prev.scores,
    hostPlays: game.host_plays ?? prev.hostPlays ?? true,
    ffaBag: (game.ffa_bag as GameState['ffaBag']) ?? prev.ffaBag,
    usedStorytellerPrompts: game.used_storyteller_prompts ?? prev.usedStorytellerPrompts,
    digDeeper: (game.dig_deeper as GameState['digDeeper']) ?? prev.digDeeper,
    winningQuestionAuthor: roundChanged
      ? (game.winning_question_author ?? null)
      : (game.winning_question_author ?? prev.winningQuestionAuthor),
    lastRoundDeltas: (game.last_round_deltas as Record<string, number> | null) ?? prev.lastRoundDeltas,
    playerCredits: (game.player_credits as Record<string, number> | null) ?? prev.playerCredits,
    potRaise: (game.pot_raise as GameState['potRaise']) ?? prev.potRaise,
    powerupState: game.status === 'waiting' ? ((game.powerup_state as GameState['powerupState']) ?? null) : ((game.powerup_state as GameState['powerupState']) ?? prev.powerupState),
    joinRequests: prev.joinRequests,
    cardUid: game.card_uid ?? prev.cardUid,
    skipMode: game.skip_mode === 'chill' ? 'chill' : (game.skip_mode ?? prev.skipMode ?? 'degen'),
    scoredRounds: game.scored_rounds ?? prev.scoredRounds,
    usedLiarPrompts: game.used_liar_prompts ?? prev.usedLiarPrompts,
    liarVotes: (game.liar_votes as Record<string, string> | null) ?? prev.liarVotes ?? {},
    liarWallet: game.game_phase === 'liar-reveal' ? (game.liar_wallet ?? prev.liarWallet ?? null) : null,
    liarIsMe: roundChanged ? null : prev.liarIsMe,
    storytellerChoice: reveal
      ? (game.storyteller_choice ?? prev.storytellerChoice ?? null)
      : (prev.storytellerChoice ?? null),
    ...(roundChanged || playerChanged ? { votes: {}, voteCount: 0, submittedQuestions: roundChanged ? [] : prev.submittedQuestions } : {}),
  };
}

export function nextHotSeatId(players: { id: string }[], currentId: string | null): string | null {
  if (players.length === 0) return null;
  const idx = players.findIndex((p) => p.id === currentId);
  const next = ((idx < 0 ? 0 : idx) + 1) % players.length;
  return players[next]?.id ?? null;
}

export function totalRoundsFor(numQuestions: number, playerCount: number): number {
  if (numQuestions === -2) return Math.max(playerCount, 1) * 2;
  return numQuestions > 0 ? numQuestions : Math.max(playerCount, 1);
}

export function historyWith(history: Record<string, string> | undefined, round: number, wallet: string | null): Record<string, string> {
  if (!wallet) return { ...(history ?? {}) };
  return { ...(history ?? {}), [String(round)]: wallet };
}

export type Spice = SpiceSetting;
