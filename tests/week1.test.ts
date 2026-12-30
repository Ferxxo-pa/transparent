import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CURRENCY,
  formatTokens,
  COUNTER_COST,
  SKIP_COST,
  STARTING_COINS,
  cardPlayLine,
  circulateCard,
  decideCardRoom,
  declineBounty,
  doubleOffer,
  drawRecipient,
  emptyRaise,
  freshCoins,
  gameOverTitle,
  liarCaughtLabel,
  offerCoins,
  payToSkip,
  pointsLabel,
  questionVoteLabel,
  shouldRetryPlay,
  starterCards,
  takeBounty,
  tapHeadline,
  tiedLeaders,
} from '../src/lib/week1.ts';
import { applySkipScore, gameOverHeadline } from '../src/lib/gameDesign.ts';
import { afterpartyLine, buildAfterparty } from '../src/lib/afterparty.ts';

test('points use pt for one and pts otherwise', () => {
  assert.equal(pointsLabel(1), '1 pt');
  assert.equal(pointsLabel(2), '2 pts');
});

test('a tied lead is a tie, not a host win', () => {
  assert.equal(tiedLeaders([
    { id: 'host', points: 2, honesty: 0.5 },
    { id: 'maya', points: 2, honesty: 0.5 },
  ]), true);
  assert.equal(gameOverHeadline('classic', 'host', true), "it's a tie.");
  assert.equal(gameOverTitle('host', true), "it's a tie.");
});

test('exposer vote label never exceeds the eligible table', () => {
  assert.equal(questionVoteLabel(3, 2), '2/2 voted');
  assert.equal(questionVoteLabel(1, 2), '1/2 voted');
});

test('liar caught label does not invent a voter', () => {
  assert.equal(liarCaughtLabel(0, 0), 'no votes cast.');
  assert.equal(liarCaughtLabel(2, 3), '2/3 caught them');
});

test('every player starts a game with 100 tokens', () => {
  assert.equal(CURRENCY.name, 'Tokens');
  assert.equal(formatTokens(100), '100 tokens');
  assert.deepEqual(freshCoins(['a', 'b']), { a: STARTING_COINS, b: STARTING_COINS });
});

test('raise the pot counters, takes, declines, and caps at 3', () => {
  let coins = freshCoins(['hot', 'maya', 'devon', 'ari']);
  let raise = emptyRaise();
  const first = offerCoins({ raise, coins, wallet: 'maya', amount: COUNTER_COST, hotSeat: 'hot' });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  coins = first.coins;
  raise = first.raise;
  assert.equal(raise.bounty, 20);
  assert.equal(coins.maya, 80);
  const taken = takeBounty({ raise, coins, hotSeat: 'hot' });
  assert.equal(taken.coins.hot, 120);

  raise = emptyRaise();
  coins = freshCoins(['hot', 'maya']);
  const offered = offerCoins({ raise, coins, wallet: 'maya', amount: COUNTER_COST, hotSeat: 'hot' });
  assert.equal(offered.ok, true);
  if (!offered.ok) return;
  const declined = declineBounty({ raise: offered.raise, coins: offered.coins });
  assert.equal(declined.coins.maya, 100);

  raise = emptyRaise();
  coins = freshCoins(['hot', 'a', 'b', 'c', 'd']);
  for (const wallet of ['a', 'b', 'c']) {
    const next = offerCoins({ raise, coins, wallet, amount: COUNTER_COST, hotSeat: 'hot' });
    assert.equal(next.ok, true);
    if (!next.ok) return;
    raise = next.raise;
    coins = next.coins;
  }
  const capped = offerCoins({ raise, coins, wallet: 'd', amount: COUNTER_COST, hotSeat: 'hot' });
  assert.equal(capped.ok, false);
});

test('pay to skip uses the skip constant and can be free', () => {
  const coins = freshCoins(['hot', 'maya']);
  const paid = payToSkip({ raise: emptyRaise(), coins, hotSeat: 'hot' });
  assert.equal(paid.ok, true);
  if (!paid.ok) return;
  assert.equal(paid.coins.hot, STARTING_COINS - SKIP_COST);
  const chill = payToSkip({ raise: emptyRaise(), coins, hotSeat: 'hot', free: true });
  assert.equal(chill.ok, true);
  if (!chill.ok) return;
  assert.equal(chill.coins.hot, STARTING_COINS);
});

test('double it adds 20 from the game only when the pot is 20', () => {
  const coins = freshCoins(['maya']);
  const raise = { ...emptyRaise(), bounty: COUNTER_COST, escrow: { devon: COUNTER_COST } };
  const doubled = doubleOffer({ raise, coins, wallet: 'maya' });
  assert.equal(doubled.ok, true);
  if (!doubled.ok) return;
  assert.equal(doubled.raise.bounty, 40);
  assert.equal(doubled.raise.gamePaid, 20);
  assert.equal(doubled.coins.maya, STARTING_COINS);
  const tooBig = doubleOffer({ raise: { ...raise, bounty: 40 }, coins, wallet: 'maya' });
  assert.equal(tooBig.ok, false);
});

test('a player who cannot afford a degen pass can still pass', () => {
  const paid = payToSkip({ raise: emptyRaise(), coins: { hot: 0 }, hotSeat: 'hot' });
  assert.equal(paid.ok, true);
  if (paid.ok) assert.equal(paid.coins.hot, 0);
});

test('offers are 20, cap at 60, and a decline refunds only contributions', () => {
  let coins = freshCoins(['hot', 'a', 'b', 'c']);
  let raise = emptyRaise();
  for (const wallet of ['a', 'b', 'c']) {
    const next = offerCoins({ raise, coins, wallet, amount: 20, hotSeat: 'hot' });
    assert.equal(next.ok, true);
    if (!next.ok) return;
    raise = next.raise;
    coins = next.coins;
  }
  assert.equal(raise.bounty, 60);
  const over = offerCoins({ raise, coins, wallet: 'a', amount: 20, hotSeat: 'hot' });
  assert.equal(over.ok, false);
  const declined = declineBounty({ raise, coins });
  assert.equal(declined.coins.a, 100);
  assert.equal(declined.coins.hot, 100);
});

test('a rematch keeps a circulated card owner and history', () => {
  const card = starterCards('maya', 47)[0]!;
  const moved = circulateCard({ card, playedBy: 'maya', table: ['maya', 'devon', 'ari'] });
  const rematchHand = [{ ...moved }];
  assert.equal(rematchHand[0]?.ownerWallet, moved.ownerWallet);
  assert.equal(rematchHand[0]?.uses, 1);
  assert.equal(rematchHand[0]?.gamesPlayed, 1);
});

test('a played card goes to another player and keeps its history', () => {
  const card = starterCards('maya', 47)[0]!;
  const moved = circulateCard({ card, playedBy: 'maya', table: ['maya', 'devon', 'ari'] });
  assert.notEqual(moved.ownerWallet, 'maya');
  assert.equal(moved.uses, 1);
  assert.equal(moved.gamesPlayed, 1);
  assert.match(cardPlayLine(card), /REVERSE #0047/);
  const again = drawRecipient({ roster: ['maya', 'devon', 'ari'], playedBy: 'maya', seed: 'game:card' });
  assert.equal(again, drawRecipient({ roster: ['maya', 'devon', 'ari'], playedBy: 'maya', seed: 'game:card' }));
});

test('a play receipt blocks a retry', () => {
  assert.equal(shouldRetryPlay(null), true);
  assert.equal(shouldRetryPlay('game:card:maya:0'), false);
});

test('a pass does not change points or rounds', () => {
  const scores = applySkipScore({ hot: { transparent: 1, fake: 0, rounds: 1, points: 2 } }, 'hot');
  assert.equal(scores.hot?.points, 2);
  assert.equal(scores.hot?.rounds, 1);
  assert.equal(scores.hot?.fake, 0);
});

test('afterparty hides names until a player opts in', () => {
  const game = {
    players: [{ id: 'a', name: 'Maya' }, { id: 'b', name: 'Devon' }],
    scores: { a: { transparent: 2, fake: 0, rounds: 2, points: 2 }, b: { transparent: 0, fake: 2, rounds: 2, points: 1 } },
    numQuestions: 2,
  } as unknown as import('../src/types/game.ts').GameState;
  const hidden = afterpartyLine(buildAfterparty(game, [], new Date('2026-12-26T12:00:00Z')));
  assert.match(hidden, /a player|no winner/);
  assert.doesNotMatch(hidden, /Maya|Devon/);
  const shown = afterpartyLine(buildAfterparty(game, ['a', 'b'], new Date('2026-12-26T12:00:00Z')));
  assert.match(shown, /maya|devon/);
});

test('card room tap creates, joins, or asks for a fresh tap window', () => {
  assert.equal(decideCardRoom({ openRoomCode: null, openStatus: null }), 'create');
  assert.equal(decideCardRoom({ openRoomCode: '123-456', openStatus: 'waiting' }), 'join');
  assert.equal(tapHeadline('first'), "You're the first finder");
  assert.equal(tapHeadline('hand'), 'In your hand');
});
