import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawForMatch, ownerAgrees, receiptsForMatch } from '../scripts/ownership.mjs';
import { canApplyRoomRefresh } from '../src/lib/roomRefresh.ts';

test('ownership joins one receipt for the exact match and ignores receipt order', () => {
  const receipts = [
    { card_id: 'card', match_id: 'old', player_wallet: 'bob', accepted: true, deposit_state: 'applied', reconciled: true },
    { card_id: 'card', match_id: 'now', player_wallet: 'alice', accepted: true, deposit_state: 'applied', reconciled: false },
  ];
  const reversed = [...receipts].reverse();
  assert.equal(receiptsForMatch(receipts, 'card', 'now').applied?.player_wallet, 'alice');
  assert.equal(receiptsForMatch(reversed, 'card', 'now').applied?.player_wallet, 'alice');
  assert.equal(receiptsForMatch(receipts, 'card', 'old').applied?.player_wallet, 'bob');
});

test('a confirmed draw is bound to the same match and recipient', () => {
  const draws = [
    { card_id: 'card', match_id: 'now', recipient: 'cara', transfer_status: 'transferred', transfer_sig: 'sig', transfer_confirmed_at: 'now' },
  ];
  assert.equal(drawForMatch(draws, 'card', 'now', 'cara')?.recipient, 'cara');
  assert.equal(drawForMatch(draws, 'card', 'old', 'cara'), null);
  assert.equal(ownerAgrees({
    dbOwner: 'alice',
    chainOwner: 'escrow',
    custody: 'custody',
    escrow: 'escrow',
    appliedDeposit: true,
    depositor: 'alice',
  }), true);
  assert.equal(ownerAgrees({
    dbOwner: 'alice',
    chainOwner: 'alice',
    custody: 'custody',
    escrow: 'escrow',
    appliedDeposit: true,
    depositor: 'alice',
  }), false);
});

test('a settled founder card is accepted after the applied deposit', () => {
  const custody = 'custody';
  const escrow = 'escrow';
  assert.equal(ownerAgrees({
    dbOwner: 'cara',
    chainOwner: 'cara',
    custody,
    escrow,
    appliedDeposit: true,
    depositor: 'alice',
    settledRecipient: 'cara',
  }), true);
  assert.equal(ownerAgrees({
    dbOwner: 'alice',
    chainOwner: 'alice',
    custody,
    escrow,
    appliedDeposit: true,
    depositor: 'alice',
    settledRecipient: 'alice',
  }), true);
  assert.equal(ownerAgrees({
    dbOwner: 'alice',
    chainOwner: escrow,
    custody,
    escrow,
    appliedDeposit: true,
    depositor: 'alice',
  }), true);
  assert.equal(ownerAgrees({
    dbOwner: 'alice',
    chainOwner: 'alice',
    custody,
    escrow,
    appliedDeposit: true,
    depositor: 'alice',
  }), false);
});

test('a stale lobby refresh cannot apply after the room generation moves', () => {
  assert.equal(canApplyRoomRefresh({
    requestGameId: 'game',
    requestGen: 1,
    currentGameId: 'game',
    currentGen: 2,
    previousGameId: 'game',
  }), false);
});
