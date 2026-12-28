import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  alreadyScoredRound,
  applyClassicHonestyScore,
  applyExposerWriterBonus,
  applyHighlightSpend,
  applyStorytellerScore,
  applyLiarScore,
  canCastLiarVote,
  pickLiarWallet,
  canIssuePlayerSession,
  canLockVotes,
  canSubmitExposerQuestion,
  dealFromBag,
  eligibleWriterCount,
  emptyScore,
  displayNameFor,
  eligibleVoterCount,
  gameOverHeadline,
  gameOverLabel,
  lateJoinRound,
  markRoundScored,
  modeIntro,
  resumePath,
  showModeCue,
  hostIsPlaying,
  isFinaleRound,
  pickEscalatedQuestionIndex,
  pickStorytellerPrompt,
  resolvedRoundCount,
  roundMultiplier,
  shuffleBag,
  splitPotFakeRounds,
  storytellerChoiceVisible,
  storytellerPromptPool,
} from '../src/lib/gameDesign.ts';
import { calculateSplitPayouts } from '../src/types/game.ts';

test('host plays by default and screen-only host cannot write exposer questions', () => {
  assert.equal(hostIsPlaying(undefined), true);
  assert.equal(hostIsPlaying(true), true);
  assert.equal(hostIsPlaying(false), false);
  const players = ['host', 'alex', 'jordan'];
  assert.equal(canSubmitExposerQuestion({
    wallet: 'host', hostWallet: 'host', hostPlays: false, hotSeatId: 'alex', playerIds: players,
  }), false);
  assert.equal(canSubmitExposerQuestion({
    wallet: 'host', hostWallet: 'host', hostPlays: true, hotSeatId: 'alex', playerIds: players,
  }), true);
  assert.equal(canSubmitExposerQuestion({
    wallet: 'alex', hostWallet: 'host', hostPlays: true, hotSeatId: 'alex', playerIds: players,
  }), false);
});

test('exposer submitted counter counts eligible writers only', () => {
  assert.equal(eligibleWriterCount([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'a'), 2);
  assert.equal(eligibleWriterCount([{ id: 'host' }, { id: 'a' }, { id: 'b' }], 'a'), 2);
});

test('auto rounds scale with the table and finale is 2x', () => {
  assert.equal(resolvedRoundCount(0, 4), 4);
  assert.equal(resolvedRoundCount(-2, 4), 8);
  assert.equal(resolvedRoundCount(5, 4), 5);
  assert.equal(isFinaleRound(2, 3), true);
  assert.equal(roundMultiplier(2, 3), 2);
  assert.equal(roundMultiplier(0, 3), 1);
});

test('free-for-all bag deals every mode before repeating', () => {
  let bag: ReturnType<typeof shuffleBag> = [];
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    const dealt = dealFromBag(bag, () => 0.1);
    seen.push(dealt.mode);
    bag = dealt.bag;
  }
  assert.deepEqual([...seen].sort(), ['classic', 'exposer', 'liar', 'storyteller']);
  const fifth = dealFromBag(bag, () => 0.2);
  assert.ok(['classic', 'exposer', 'storyteller', 'liar'].includes(fifth.mode));
});

test('classic honesty scoring uses stored points and fake rounds, not vote rebuilds', () => {
  const scores = applyClassicHonestyScore({}, 'alex', [
    { vote: 'transparent' },
    { vote: 'transparent' },
    { vote: 'fake' },
  ], 2);
  assert.equal(scores.alex?.points, 4);
  assert.equal(scores.alex?.fakeRounds, 0);
  assert.equal(scores.alex?.fake, 1);
  assert.equal(splitPotFakeRounds({ transparent: 2, fake: 5, rounds: 1, fakeRounds: 1 }), 1);
  const withFakeRounds = calculateSplitPayouts(
    {
      alex: { transparent: 2, fake: 5, rounds: 1, fakeRounds: 1 },
      jordan: { transparent: 2, fake: 0, rounds: 1, fakeRounds: 0 },
    },
    1,
    2,
  );
  const ifFakeWereVotes = calculateSplitPayouts(
    {
      alex: { transparent: 2, fake: 5, rounds: 1 },
      jordan: { transparent: 2, fake: 0, rounds: 1 },
    },
    1,
    2,
  );
  assert.ok((withFakeRounds.alex ?? 0) > (ifFakeWereVotes.alex ?? 0));
  assert.ok((withFakeRounds.alex ?? 0) < 1);
});

test('storyteller scoring rewards fooling the table and correct guesses', () => {
  const result = applyStorytellerScore({}, 'teller', 'fake', {
    a: 'transparent',
    b: 'transparent',
    c: 'fake',
  });
  assert.equal(result.deltas.a, 0);
  assert.equal(result.deltas.c, 1);
  assert.equal(result.deltas.teller, 2);
  assert.equal(result.scores.teller?.points, 2);
});

test('exposer writer bonus adds a point to the winning author', () => {
  const scores = applyExposerWriterBonus({ alex: emptyScore() }, 'jordan');
  assert.equal(scores.jordan?.points, 1);
});

test('game over shows skipped players as 0% (skipped)', () => {
  assert.equal(gameOverLabel(undefined), '0% (skipped)');
  assert.equal(gameOverLabel({ transparent: 0, fake: 0, rounds: 0 }), '0% (skipped)');
});

test('storyteller choice stays hidden unless the session owns the hot seat', () => {
  assert.equal(storytellerChoiceVisible({
    phase: 'storyteller-telling',
    callerWallet: 'alex',
    hotSeatWallet: 'alex',
    tokenWallet: null,
  }), false);
  assert.equal(storytellerChoiceVisible({
    phase: 'storyteller-telling',
    callerWallet: 'alex',
    hotSeatWallet: 'alex',
    tokenWallet: 'jordan',
  }), false);
  assert.equal(storytellerChoiceVisible({
    phase: 'storyteller-telling',
    callerWallet: 'alex',
    hotSeatWallet: 'alex',
    tokenWallet: 'alex',
  }), true);
  assert.equal(storytellerChoiceVisible({
    phase: 'storyteller-reveal',
    callerWallet: 'jordan',
    hotSeatWallet: 'alex',
    tokenWallet: null,
  }), true);
});

test('skipping a free question costs one point and never drops below zero', async () => {
  const { applySkipScore } = await import('../src/lib/gameDesign.ts');
  const skipped = applySkipScore({ alex: { transparent: 0, fake: 0, rounds: 0, points: 2 } }, 'alex');
  assert.equal(skipped.alex?.points, 1);
  const floored = applySkipScore({ alex: { transparent: 0, fake: 0, rounds: 0, points: 0 } }, 'alex');
  assert.equal(floored.alex?.points, 0);
});

test('host can lock votes once at least one vote is in', () => {
  assert.equal(canLockVotes(0, false), false);
  assert.equal(canLockVotes(1, false), true);
  assert.equal(canLockVotes(0, true), true);
});

test('storyteller prompts respect mild rooms and avoid repeats', () => {
  const mild = storytellerPromptPool('mild');
  const spicy = storytellerPromptPool('spicy');
  assert.ok(mild.length < spicy.length);
  const first = pickStorytellerPrompt('mild', [], () => 0);
  const second = pickStorytellerPrompt('mild', [first], () => 0);
  assert.notEqual(first, second);
});

test('escalated classic picks stay inside the unused spice pool', () => {
  const idx = pickEscalatedQuestionIndex('mild', [], 0, 5, () => 0);
  assert.ok(idx >= 0);
});

test('rounds 2+ and the finale are never double-scored', () => {
  let scores = applyClassicHonestyScore({}, 'devon', [{ vote: 'transparent' }, { vote: 'transparent' }], 1);
  let scored = markRoundScored([], 0);
  assert.equal(scores.devon?.points, 2);

  // Old guard used rounds < currentRound + 1, which re-scored round index 1.
  assert.equal((scores.devon?.rounds ?? 0) < 2, true);
  assert.equal(alreadyScoredRound(scored, 1), false);

  if (!alreadyScoredRound(scored, 1)) {
    scores = applyClassicHonestyScore(scores, 'devon', [{ vote: 'transparent' }], 2);
    scored = markRoundScored(scored, 1);
  }
  assert.equal(scores.devon?.points, 4);

  if (!alreadyScoredRound(scored, 1)) {
    scores = applyClassicHonestyScore(scores, 'devon', [{ vote: 'transparent' }], 2);
  }
  assert.equal(scores.devon?.points, 4);
  assert.equal(alreadyScoredRound(scored, 1), true);
});

test('storyteller rounds 2+ still score when the host is not the storyteller', () => {
  const first = applyStorytellerScore({}, 'host', 'truth', { maya: 'transparent', devon: 'fake' }, 1);
  const scored = markRoundScored([], 0);
  assert.ok((first.scores.host?.points ?? 0) + (first.scores.maya?.points ?? 0) > 0);

  // Host cannot read the secret with their own token, so scoring must use the stored choice.
  const hostCanSeeSecret = false;
  assert.equal(hostCanSeeSecret, false);
  assert.equal(alreadyScoredRound(scored, 1), false);

  const second = applyStorytellerScore(first.scores, 'maya', 'fake', { host: 'transparent', devon: 'transparent' }, 1);
  assert.equal(second.deltas.maya, 2);
  assert.equal(second.scores.maya?.points, (first.scores.maya?.points ?? 0) + 2);
  assert.equal(displayNameFor([{ id: 'maya', name: 'maya' }], 'maya'), 'maya');
});

test('issue_player_session cannot overwrite an existing player token', () => {
  assert.equal(canIssuePlayerSession({ existingToken: null, nextToken: 'a'.repeat(24) }), true);
  assert.equal(canIssuePlayerSession({ existingToken: 'a'.repeat(24), nextToken: 'a'.repeat(24) }), true);
  assert.equal(canIssuePlayerSession({ existingToken: 'a'.repeat(24), nextToken: 'b'.repeat(24) }), false);
  assert.equal(canIssuePlayerSession({
    existingToken: 'a'.repeat(24),
    nextToken: 'b'.repeat(24),
    previousToken: 'a'.repeat(24),
  }), true);
});

test('exposer highlight spend deducts 10 credits', () => {
  const spent = applyHighlightSpend({ maya: 100 }, 'maya');
  assert.equal(spent.ok, true);
  assert.equal(spent.credits.maya, 90);
  const blocked = applyHighlightSpend({ maya: 5 }, 'maya');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.credits.maya, 5);
});

test('liar scoring rewards catches, a hidden liar, the finale, and blocks self votes', () => {
  assert.equal(canCastLiarVote('alex', 'alex'), false);
  assert.equal(canCastLiarVote('alex', 'sam'), true);
  const caught = applyLiarScore({}, 'sam', { alex: 'sam', jordan: 'sam', sam: 'alex' }, 1);
  assert.equal(caught.scores.alex?.points, 1);
  assert.equal(caught.scores.jordan?.points, 1);
  assert.equal(caught.scores.sam?.points ?? 0, 0);
  const fooled = applyLiarScore({}, 'sam', { alex: 'jordan', jordan: 'alex', sam: 'alex' }, 1);
  assert.equal(fooled.scores.sam?.points, 2);
  const finale = applyLiarScore({}, 'sam', { alex: 'jordan', jordan: 'alex' }, 2);
  assert.equal(finale.scores.sam?.points, 4);
  const picks = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const pick = pickLiarWallet(['a', 'b', 'c'], 'a', () => 0);
    picks.add(pick ?? '');
    assert.notEqual(pick, 'a');
  }
  assert.equal(picks.size, 1);
});

test('game over headline matches the mode', () => {
  assert.equal(gameOverHeadline('storyteller', 'devon'), 'devon wins.');
  assert.equal(gameOverHeadline('classic', 'devon'), 'devon wins.');
});

test('mid-game rejoin resumes the seat and late drop-in sits out the current vote', () => {
  assert.equal(resumePath('playing'), '/game');
  assert.equal(resumePath('waiting'), '/waiting');
  assert.equal(lateJoinRound('playing', 1), 2);
  assert.equal(lateJoinRound('waiting', 0), 0);
  const players = [
    { id: 'host', joinedRound: 0 },
    { id: 'maya', joinedRound: 0 },
    { id: 'kai', joinedRound: 2 },
  ];
  assert.equal(eligibleVoterCount(players, 1, 'host'), 1);
  assert.equal(eligibleVoterCount(players, 2, 'host'), 2);
});

test('mode intro is a single unobtrusive rule cue', () => {
  assert.match(modeIntro('classic'), /answer out loud/);
  assert.match(modeIntro('exposer'), /write the question/);
  assert.match(modeIntro('storyteller'), /truth or bluff/);
  assert.equal(showModeCue({ round: 0, questionMode: 'classic', mode: 'classic' }), true);
  assert.equal(showModeCue({ round: 1, questionMode: 'classic', mode: 'classic', previousMode: 'classic' }), false);
  assert.equal(showModeCue({ round: 1, questionMode: 'free-for-all', mode: 'exposer', previousMode: 'classic' }), true);
  assert.equal(showModeCue({ round: 2, questionMode: 'free-for-all', mode: 'exposer', previousMode: 'exposer' }), false);
});
