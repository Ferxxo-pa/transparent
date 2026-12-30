import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownerAgrees, classifyOwnership } from '../scripts/ownership.mjs';

test('applied deposits stay bound to the stored depositor while the card is in escrow', () => {
  const custody = 'custody';
  const escrow = 'escrow';
  assert.equal(ownerAgrees({
    dbOwner: 'alice',
    chainOwner: escrow,
    custody,
    escrow,
    appliedDeposit: true,
    depositor: 'alice',
  }), true);
  assert.equal(ownerAgrees({
    dbOwner: 'mallory',
    chainOwner: escrow,
    custody,
    escrow,
    openDeposit: true,
    depositor: 'alice',
  }), false);
  assert.equal(classifyOwnership({ dbOwner: 'alice', appliedDeposit: true }), 'deposited');
  assert.equal(ownerAgrees({
    dbOwner: 'alice',
    chainOwner: 'alice',
    custody,
    escrow,
    appliedDeposit: true,
    depositor: 'alice',
  }), false);
});

test('held cards still require the chain owner to match the database owner', () => {
  const custody = 'custody';
  const escrow = 'escrow';
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: 'alice', custody, escrow }), true);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow }), false);
  assert.equal(ownerAgrees({ dbOwner: 'unclaimed', chainOwner: custody, custody, escrow }), true);
});
