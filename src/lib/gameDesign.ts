import { QUESTIONS, STORYTELLER_PROMPTS, type PlayerScore } from '../types/game.ts';
import { isMildQuestion, questionIndices, type SpiceSetting } from './spice.ts';

export type RoundMode = 'classic' | 'exposer' | 'storyteller' | 'liar';

export const FFA_BAG: RoundMode[] = ['classic', 'exposer', 'storyteller', 'liar'];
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

export const MILD_STORYTELLER_PROMPTS: readonly string[] = [
  'Tell us about the most embarrassing thing that happened to you in public.',
  "Tell us about a time you completely bombed at something you thought you'd be good at.",
  'Tell us about the worst text you accidentally sent to the wrong person.',
  "Tell us about a time you got caught doing something you shouldn't have been doing.",
  'Tell us about your most embarrassing moment at a party.',
  "Tell us about the craziest thing you've ever done on a dare.",
  'Tell us about a time you broke a rule and almost got caught.',
  "Tell us about the most random encounter you've had with a stranger.",
  'Tell us about a time something unbelievable happened that nobody believed.',
  'Tell us about your worst first date ever.',
  'Tell us about the biggest lie you ever told that somehow worked out.',
  'Tell us about a time you pretended to know something and got way in over your head.',
  'Tell us about the most money you ever wasted on something stupid.',
  'Tell us about a time you had to fake being an expert at something.',
  'Tell us about a childhood memory that still makes you cringe.',
  'Tell us about a time you got hopelessly lost and refused to ask for directions.',
  'Tell us about the worst haircut or outfit you ever committed to in public.',
  'Tell us about a time you laughed at the worst possible moment.',
  'Tell us about a school or work fail that still makes you wince.',
  'Tell us about a time you tried to impress someone and it backfired immediately.',
];

export function storytellerPromptPool(spice: SpiceSetting | undefined): string[] {
  if (spice === 'spicy') return [...STORYTELLER_PROMPTS, ...MILD_STORYTELLER_PROMPTS.filter((p) => !STORYTELLER_PROMPTS.includes(p))];
  return [...MILD_STORYTELLER_PROMPTS];
}

export const MILD_LIAR_PROMPTS: readonly string[] = [
  'What is a small habit you hope nobody notices?',
  'What is the last thing you pretended to understand?',
  'What is a compliment you still remember?',
  'What is the most ordinary thing that made your day?',
  'What is a rule you quietly ignore?',
  'What is the snack you would defend?',
  'What is a song you know every word of?',
  'What is the last excuse you used to leave early?',
  'What is something you are weirdly proud of?',
  'What is a place you go when you want quiet?',
  'What is the chore you always put off?',
  'What is a nickname you never asked for?',
];

export function liarPromptPool(spice: SpiceSetting | undefined): string[] {
  if (spice === 'spicy') return [...MILD_LIAR_PROMPTS, ...STORYTELLER_PROMPTS];
  return [...MILD_LIAR_PROMPTS];
}

export function pickLiarPrompt(
  spice: SpiceSetting | undefined,
  used: string[],
  rng: () => number = Math.random,
): string {
  const pool = liarPromptPool(spice);
  const unused = pool.filter((prompt) => !used.includes(prompt));
  const source = unused.length > 0 ? unused : pool;
  return source[Math.floor(rng() * source.length)] ?? pool[0]!;
}

export function pickLiarWallet(
  playerIds: string[],
  previousLiar: string | null | undefined,
  rng: () => number = Math.random,
): string | null {
  if (playerIds.length === 0) return null;
  const pool = playerIds.length >= 3 && previousLiar
    ? playerIds.filter((id) => id !== previousLiar)
    : playerIds;
  const source = pool.length > 0 ? pool : playerIds;
  return source[Math.floor(rng() * source.length)] ?? source[0] ?? null;
}

export function canCastLiarVote(voter: string, target: string): boolean {
  return Boolean(voter && target && voter !== target);
}

export function applyLiarScore(
  scores: Record<string, PlayerScore>,
  liarWallet: string,
  votes: Record<string, string>,
  multiplier = 1,
): { scores: Record<string, PlayerScore>; deltas: Record<string, number> } {
  const next = { ...scores };
  const deltas: Record<string, number> = {};
  const entries = Object.entries(votes).filter(([voter, target]) => canCastLiarVote(voter, target));
  let caught = 0;
  for (const [voter, target] of entries) {
    const existing = scoreOf(next, voter);
    const delta = target === liarWallet ? multiplier : 0;
    if (target === liarWallet) caught += 1;
    next[voter] = {
      ...existing,
      rounds: existing.rounds + 1,
      points: (existing.points ?? 0) + delta,
    };
    deltas[voter] = (deltas[voter] ?? 0) + delta;
  }
  const liarDelta = caught < entries.length / 2 ? 2 * multiplier : 0;
  const liar = scoreOf(next, liarWallet);
  next[liarWallet] = {
    ...liar,
    rounds: liar.rounds + (deltas[liarWallet] == null ? 1 : 0),
    points: (liar.points ?? 0) + liarDelta,
  };
  deltas[liarWallet] = (deltas[liarWallet] ?? 0) + liarDelta;
  return { scores: next, deltas };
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
      points: Math.max(0, (existing.points ?? 0) - 1),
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
    const pts = score.points ?? 0;
    return `${pts} ${Math.abs(pts) === 1 ? 'pt' : 'pts'} · ${pct}%`;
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

export function alreadyScoredRound(scoredRounds: number[] | null | undefined, round: number): boolean {
  return (scoredRounds ?? []).includes(round);
}

export function markRoundScored(scoredRounds: number[] | null | undefined, round: number): number[] {
  const next = [...(scoredRounds ?? [])];
  if (!next.includes(round)) next.push(round);
  return next;
}

export function canIssuePlayerSession(opts: {
  existingToken?: string | null;
  nextToken: string;
  previousToken?: string | null;
}): boolean {
  if (!opts.nextToken || opts.nextToken.length < 16) return false;
  if (!opts.existingToken) return true;
  if (opts.existingToken === opts.nextToken) return true;
  return Boolean(opts.previousToken && opts.previousToken === opts.existingToken);
}

export function applyHighlightSpend(
  credits: Record<string, number> | undefined,
  wallet: string,
  cost = DIG_DEEPER_COST,
): { ok: boolean; credits: Record<string, number> } {
  if (creditsOf(credits, wallet) < cost) return { ok: false, credits: { ...(credits ?? {}) } };
  return { ok: true, credits: addCredits(credits, wallet, -cost) };
}

const TABLE_ALIASES = ['ruby', 'ace', 'nova', 'blue', 'maya', 'devon', 'lux', 'rio', 'kit', 'sol', 'ivy', 'jules', 'nico', 'remy', 'ash', 'quin', 'fern', 'moss'];

export function isGenericPlayerName(name?: string | null): boolean {
  const value = (name ?? '').trim();
  if (!value) return true;
  if (value.includes('...')) return true;
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);
}

export function assignTableAlias(wallet: string, takenNames: string[]): string {
  const taken = new Set(takenNames.map((name) => name.trim().toLowerCase()).filter(Boolean));
  let hash = 2166136261;
  for (let i = 0; i < wallet.length; i += 1) hash = Math.imul(hash ^ wallet.charCodeAt(i), 16777619);
  const start = Math.abs(hash) % TABLE_ALIASES.length;
  for (let i = 0; i < TABLE_ALIASES.length; i += 1) {
    const alias = TABLE_ALIASES[(start + i) % TABLE_ALIASES.length]!;
    if (!taken.has(alias)) return alias;
  }
  let n = 2;
  while (taken.has(`guest${n}`)) n += 1;
  return `guest${n}`;
}

export function displayNameFor(
  players: { id: string; name?: string }[],
  wallet: string,
): string {
  return players.find((p) => p.id === wallet)?.name?.trim() || 'player';
}

export function modeIntro(mode: string | null | undefined): string {
  if (mode === 'exposer') return 'friends write the question. the table picks one.';
  if (mode === 'storyteller') return 'truth or bluff. the table guesses.';
  return 'answer out loud. the table decides if it is real.';
}

export function showModeCue(opts: {
  round: number;
  questionMode: string | null | undefined;
  mode: string | null | undefined;
  previousMode?: string | null;
}): boolean {
  if (opts.round <= 0) return true;
  return opts.questionMode === 'free-for-all' && !!opts.previousMode && opts.previousMode !== opts.mode;
}

export function playerEligibleThisRound(
  player: { id: string; joinedRound?: number },
  currentRound: number,
  hotSeatId: string | null | undefined,
): boolean {
  if (player.id === hotSeatId) return false;
  return (player.joinedRound ?? 0) <= currentRound;
}

export function eligibleVoterCount(
  players: { id: string; joinedRound?: number }[],
  currentRound: number,
  hotSeatId: string | null | undefined,
): number {
  return players.filter((p) => playerEligibleThisRound(p, currentRound, hotSeatId)).length;
}

export function resumePath(status: string | null | undefined): '/waiting' | '/game' | '/gameover' | null {
  if (status === 'waiting') return '/waiting';
  if (status === 'playing' || status === 'voting') return '/game';
  if (status === 'gameover') return '/gameover';
  return null;
}

export function lateJoinRound(status: string | null | undefined, currentRound: number): number {
  if (status === 'playing' || status === 'voting') return currentRound + 1;
  return 0;
}

export function gameOverHeadline(mode: string | undefined, winnerName: string, tied = false): string {
  void mode;
  if (tied) return "it's a tie.";
  const name = (winnerName || 'nobody').toLowerCase();
  return `${name} wins.`;
}
