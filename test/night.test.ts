import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MESSAGES,
  joinDecision,
  rematchPatch,
  secondsLeft,
  shareUrl,
} from '../src/lib/night.ts';

test('invite link opens the join screen with the code in the path', () => {
  assert.equal(
    shareUrl('http://127.0.0.1:5173/', '123-456'),
    'http://127.0.0.1:5173/join/123-456',
  );
});

test('a wrong code, a full room, and a started game each get a plain message', () => {
  assert.equal(joinDecision({ found: false, status: 'waiting', seated: false, playerCount: 0 }).action, 'block');
  assert.match(
    (joinDecision({ found: false, status: 'waiting', seated: false, playerCount: 0 }) as { message: string }).message,
    /doesn’t match a room/,
  );
  const full = joinDecision({ found: true, status: 'waiting', seated: false, playerCount: 8 });
  assert.deepEqual(full, { action: 'block', message: MESSAGES.full });
  const started = joinDecision({ found: true, status: 'playing', seated: false, playerCount: 3 });
  assert.equal(started.action, 'block');
  assert.match((started as { message: string }).message, /already started/);
});

test('the host closing the room is explained, not a blank screen', () => {
  const closed = joinDecision({ found: true, status: 'cancelled', seated: true, playerCount: 3 });
  assert.equal(closed.action, 'block');
  assert.match((closed as { message: string }).message, /host closed/);
});

test('a player who refreshes keeps their seat even if the round started', () => {
  assert.deepEqual(
    joinDecision({ found: true, status: 'playing', seated: true, playerCount: 4 }),
    { action: 'rejoin' },
  );
  assert.deepEqual(
    joinDecision({ found: true, status: 'waiting', seated: true, playerCount: 4 }),
    { action: 'rejoin' },
  );
});

test('the answer clock counts down and then locks at zero', () => {
  assert.equal(secondsLeft(1_000, 1_000), 12);
  assert.equal(secondsLeft(1_000, 3_500), 10);
  assert.equal(secondsLeft(1_000, 13_000), 0);
  assert.equal(secondsLeft(1_000, 20_000), 0);
});

test('play again clears the round but not the room', () => {
  assert.deepEqual(rematchPatch(), {
    status: 'waiting',
    game_phase: null,
    current_round: 0,
    current_question_index: 0,
    current_hot_seat_player: null,
    storyteller_choice: null,
  });
});
