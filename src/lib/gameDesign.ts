import { QUESTIONS, STORYTELLER_PROMPTS, type PlayerScore } from '../types/game.ts';
import { isMildQuestion, questionIndices, type SpiceSetting } from './spice.ts';

export type RoundMode = 'classic' | 'exposer' | 'storyteller';

export const FFA_BAG: RoundMode[] = ['classic', 'exposer', 'storyteller'];
export const DIG_DEEPER_COST = 10;
export const EXPOSER_WRITER_CREDITS = 10;
export const STARTER_PLAY_CREDITS = 100;

export function emptyScore(): PlayerScore {
  return { transparent: 0, fake: 0, rounds: 0, points: 0, fakeRounds: 0, skipped: false };
}

export function scoreOf(scores: Record<string, PlayerScore>, wallet: string): PlayerScore {
  return scores[wallet] ?? emptyScore();
}

export function eligibleWriters(
  players: { id: string }[],
  hotSeatId: string | null | undefined,
): { id: string }[] {
  return players.filter((p) => p.id !== hotSeatId);
}

export function eligibleWriterCount(
  players: { id: string }[],
  hotSeatId: string | null | undefined,
): number {
  return Math.max(eligibleWriters(players, hotSeatId).length, 0);
}

export function hostIsPlaying(hostPlays: boolean | undefined): boolean {
  return hostPlays !== false;
}

export function canSubmitExposerQuestion(opts: {
  wallet: string;
  hostWallet: string;
  hostPlays?: boolean;
  hotSeatId: string | null | undefined;
  playerIds: string[];
}): boolean {
  if (!opts.wallet) return false;
  if (opts.wallet === opts.hotSeatId) return false;
  if (opts.wallet === opts.hostWallet && !hostIsPlaying(opts.hostPlays)) return false;
  return opts.playerIds.includes(opts.wallet);
}

export function autoRoundCount(playerCount: number, laps: 1 | 2 = 1): number {
  return Math.max(playerCount, 1) * laps;
}

export function resolvedRoundCount(numQuestions: number, playerCount: number): number {
  if (numQuestions === -2) return autoRoundCount(playerCount, 2);
  if (numQuestions > 0) return numQuestions;
  return autoRoundCount(playerCount, 1);
}

export function isFinaleRound(currentRound: number, totalRounds: number): boolean {
  return totalRounds > 0 && currentRound === totalRounds - 1;
}

export function roundMultiplier(currentRound: number, totalRounds: number): number {
  return isFinaleRound(currentRound, totalRounds) ? 2 : 1;
}

export function shuffleBag(modes: RoundMode[] = FFA_BAG, rng: () => number = Math.random): RoundMode[] {
  const bag = [...modes];
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [bag[i], bag[j]] = [bag[j]!, bag[i]!];
  }
  return bag;
}

export function dealFromBag(
  bag: RoundMode[] | null | undefined,
  rng: () => number = Math.random,
): { mode: RoundMode; bag: RoundMode[] } {
  const next = bag && bag.length > 0 ? [...bag] : shuffleBag(FFA_BAG, rng);
  const mode = next.shift() ?? 'classic';
  return { mode, bag: next };
}

export function questionTier(index: number): 1 | 2 | 3 {
  const text = QUESTIONS[index] ?? '';
  if (!isMildQuestion(text)) return 3;
  const mild = questionIndices('mild');
  const pos = mild.indexOf(index);
  if (pos < 0) return 2;
  if (pos < Math.ceil(mild.length / 3)) return 1;
  return 2;
}

export function pickEscalatedQuestionIndex(
  spice: SpiceSetting | undefined,
  used: number[],
  round: number,
  totalRounds: number,
  rng: () => number = Math.random,
): number {
  const pool = questionIndices(spice);
  const progress = totalRounds <= 1 ? 1 : round / Math.max(totalRounds - 1, 1);
  const target: 1 | 2 | 3 = progress < 0.34 ? 1 : progress < 0.67 ? 2 : 3;
  const unused = pool.filter((index) => !used.includes(index));
  const source = unused.length > 0 ? unused : pool;
  const preferred = source.filter((index) => questionTier(index) === target);
  const fallback = preferred.length > 0
    ? preferred
    : source.filter((index) => questionTier(index) <= target);
  const pickFrom = fallback.length > 0 ? fallback : source;
  return pickFrom[Math.floor(rng() * pickFrom.length)] ?? pool[0] ?? 0;
}

const MILD_STORYTELLER = new Set(STORYTELLER_PROMPTS.slice(0, 20));

export function storytellerPromptPool(spice: SpiceSetting | undefined): string[] {
  if (spice === 'spicy') return [...STORYTELLER_PROMPTS];
  return STORYTELLER_PROMPTS.filter((prompt) => MILD_STORYTELLER.has(prompt));
}

export function pickStorytellerPrompt(
  spice: SpiceSetting | undefined,
  used: string[],
  rng: () => number = Math.random,
): string {
  const pool = storytellerPromptPool(spice);
  const unused = pool.filter((prompt) => !used.includes(prompt));
  const source = unused.length > 0 ? unused : pool;
  return source[Math.floor(rng() * source.length)] ?? pool[0] ?? STORYTELLER_PROMPTS[0]!;
}

export function applyClassicHonestyScore(
  scores: Record<string, PlayerScore>,
  hotSeatWallet: string,
  votes: { vote: 'transparent' | 'fake' }[],
  multiplier = 1,
): Record<string, PlayerScore> {
  const existing = scoreOf(scores, hotSeatWallet);
  if (existing.rounds > 0 && existing.skipped) {
    // keep skip marker, still count the round below
  }
  const transparent = votes.filter((v) => v.vote === 'transparent').length;
  const fake = votes.filter((v) => v.vote === 'fake').length;
  const majorityFake = fake > votes.length / 2;
  return {
    ...scores,
    [hotSeatWallet]: {
      ...existing,
      transparent: existing.transparent + transparent,
      fake: existing.fake + fake,
      rounds: existing.rounds + 1,
      points: (existing.points ?? 0) + transparent * multiplier,
      fakeRounds: (existing.fakeRounds ?? 0) + (majorityFake ? 1 : 0),
      skipped: false,
    },
  };
}

export function applySkipScore(
  scores: Record<string, PlayerScore>,
  hotSeatWallet: string,
): Record<string, PlayerScore> {
  const existing = scoreOf(scores, hotSeatWallet);
  return {
    ...scores,
    [hotSeatWallet]: {
      ...existing,
      fake: existing.fake + 1,
      rounds: existing.rounds + 1,
      fakeRounds: (existing.fakeRounds ?? 0) + 1,
      skipped: true,
      points: existing.points ?? 0,
    },
  };
}

export function applyExposerWriterBonus(
  scores: Record<string, PlayerScore>,
  writerWallet: string | null | undefined,
  multiplier = 1,
): Record<string, PlayerScore> {
  if (!writerWallet) return scores;
  const existing = scoreOf(scores, writerWallet);
  return {
    ...scores,
    [writerWallet]: {
      ...existing,
      points: (existing.points ?? 0) + 1 * multiplier,
    },
  };
}

export interface StorytellerScoreResult {
  scores: Record<string, PlayerScore>;
  deltas: Record<string, number>;
}

export function applyStorytellerScore(
  scores: Record<string, PlayerScore>,
  storytellerWallet: string,
  choice: 'truth' | 'fake',
  votes: Record<string, 'transparent' | 'fake'>,
  multiplier = 1,
): StorytellerScoreResult {
  const next = { ...scores };
  const deltas: Record<string, number> = {};
  const correct = choice === 'truth' ? 'transparent' : 'fake';
  let fooled = 0;
  let believed = 0;
  for (const [wallet, vote] of Object.entries(votes)) {
    const existing = scoreOf(next, wallet);
    const guessedRight = vote === correct;
    const delta = guessedRight ? multiplier : 0;
    if (!guessedRight) fooled += 1;
    if (vote === 'transparent') believed += 1;
    next[wallet] = {
      ...existing,
      transparent: existing.transparent + (guessedRight ? 1 : 0),
      fake: existing.fake + (guessedRight ? 0 : 1),
      rounds: existing.rounds + 1,
      points: (existing.points ?? 0) + delta,
    };
    deltas[wallet] = (deltas[wallet] ?? 0) + delta;
  }
  const teller = scoreOf(next, storytellerWallet);
  const majorityBelieved = believed > Object.keys(votes).length / 2;
  const tellerDelta = choice === 'fake' ? fooled * multiplier : (majorityBelieved ? multiplier : 0);
  next[storytellerWallet] = {
    ...teller,
    transparent: teller.transparent + (choice === 'truth' && majorityBelieved ? 1 : 0),
    fake: teller.fake + (choice === 'fake' && fooled > 0 ? 1 : 0),
    rounds: teller.rounds + 1,
    points: (teller.points ?? 0) + tellerDelta,
    fakeRounds: (teller.fakeRounds ?? 0) + (choice === 'fake' && fooled === 0 ? 1 : 0),
  };
  deltas[storytellerWallet] = (deltas[storytellerWallet] ?? 0) + tellerDelta;
  return { scores: next, deltas };
}

export function honestyPercent(score: PlayerScore | undefined): number {
  if (!score) return 0;
  const total = score.transparent + score.fake;
  if (total <= 0) return 0;
  return Math.round((score.transparent / total) * 100);
}

export function gameOverLabel(score: PlayerScore | undefined): string {
  if (!score || score.rounds <= 0) return '0% (skipped)';
  if (score.skipped && (score.points ?? 0) === 0 && score.transparent === 0) return '0% (skipped)';
  if ((score.points ?? 0) > 0 || score.points === 0) {
    const pct = honestyPercent(score);
    return `${score.points ?? 0} pts · ${pct}%`;
  }
  return `${honestyPercent(score)}%`;
}

export function splitPotFakeRounds(score: PlayerScore): number {
  if (typeof score.fakeRounds === 'number') return score.fakeRounds;
  return score.fake;
}

export function canLockVotes(voteCount: number, timerExpired: boolean): boolean {
  return voteCount >= 1 || timerExpired;
}

export function storytellerChoiceVisible(opts: {
  phase: string | null | undefined;
  callerWallet: string | null | undefined;
  hotSeatWallet: string | null | undefined;
  tokenWallet: string | null | undefined;
}): boolean {
  if (opts.phase === 'storyteller-reveal') return true;
  if (!opts.callerWallet || !opts.hotSeatWallet || !opts.tokenWallet) return false;
  return opts.callerWallet === opts.hotSeatWallet && opts.tokenWallet === opts.callerWallet;
}

export function addCredits(
  credits: Record<string, number> | undefined,
  wallet: string,
  delta: number,
): Record<string, number> {
  const next = { ...(credits ?? {}) };
  next[wallet] = Math.max(0, (next[wallet] ?? STARTER_PLAY_CREDITS) + delta);
  return next;
}

export function creditsOf(credits: Record<string, number> | undefined, wallet: string): number {
  return credits?.[wallet] ?? STARTER_PLAY_CREDITS;
}
