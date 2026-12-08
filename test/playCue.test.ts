import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LABELS, playCue } from '../src/lib/playCue.ts';

test('home actions stay plain and the practice game is not a friday table', () => {
  assert.equal(LABELS.joinGame, 'join a game');
  assert.equal(LABELS.createGame, 'create a game');
  assert.match(LABELS.practiceTitle, /practice game with bots/i);
  assert.match(LABELS.practiceDetail, /bots/i);
  assert.equal(LABELS.practiceTitle.toLowerCase().includes('friday'), false);
  assert.equal(LABELS.startGame, 'start game');
  assert.equal(LABELS.playAgain, 'play again');
});

test('hot seat tells you it is your turn to answer', () => {
  const cue = playCue({
    isHotSeat: true,
    hasVoted: false,
    playerName: 'you',
    votesIn: 0,
    voterCount: 2,
  });
  assert.equal(cue.title, 'your turn');
  assert.match(cue.detail, /out loud/i);
  assert.match(cue.detail, /voting/i);
});

test('hot seat can finish once everyone has voted', () => {
  const cue = playCue({
    isHotSeat: true,
    hasVoted: false,
    playerName: 'you',
    votesIn: 2,
    voterCount: 2,
  });
  assert.match(cue.detail, /i'm done/i);
});

test('voters are told whose answer they are judging', () => {
  const cue = playCue({
    isHotSeat: false,
    hasVoted: false,
    playerName: 'Mira',
    votesIn: 0,
    voterCount: 2,
  });
  assert.equal(cue.title, 'your turn to vote');
  assert.match(cue.detail, /mira/i);
  assert.match(cue.detail, /truth/i);
});

test('after you vote, the screen waits instead of asking again', () => {
  const cue = playCue({
    isHotSeat: false,
    hasVoted: true,
    myVote: 'transparent',
    playerName: 'leo',
    votesIn: 1,
    voterCount: 2,
  });
  assert.equal(cue.title, LABELS.waitingOthers);
  assert.match(cue.detail, /truth/);
  assert.match(cue.detail, /1 of 2/);
});
