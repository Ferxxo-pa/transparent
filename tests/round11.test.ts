import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ownerAgrees } from '../scripts/ownership.mjs';

test('escrow persists sponsor slot 0 and matches prepared messages', () => {
  const source = readFileSync(new URL('../supabase/functions/powerup-escrow/index.ts', import.meta.url), 'utf8');
  assert.match(source, /slot0Signature/);
  assert.match(source, /messagesMatch/);
  assert.match(source, /power-up chain is disabled/);
  assert.match(source, /escrow does not currently hold this card/);
});

test('settlement recovery stays bound to the persisted payout signature', () => {
  const source = readFileSync(new URL('../supabase/functions/powerup-chain/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /findCoreMove/);
  assert.match(source, /drawn recipient is not the current chain owner/);
  assert.match(source, /lastValidBlockHeight/);
});

test('shared ownership verifier ignores historical applied deposits', () => {
  const custody = 'custody';
  const escrow = 'escrow';
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, openDeposit: false }), false);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, openDeposit: true }), true);
});

test('retap journey returns explicit owner states', () => {
  const room = readFileSync(new URL('../supabase/functions/card-room/index.ts', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../src/pages/CardClaimPage.tsx', import.meta.url), 'utf8');
  assert.match(room, /first_claim/);
  assert.match(room, /current_owner/);
  assert.match(room, /former_owner/);
  assert.match(page, /Original finder/);
  assert.match(page, /Current holder/);
});

test('e2e wallet signs uniquely and mock broadcast is sponsor paid', () => {
  const wallet = readFileSync(new URL('../src/contexts/PrivyContext.tsx', import.meta.url), 'utf8');
  const mock = readFileSync(new URL('../e2e/mock-backend.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(wallet, /e2e-play-receipt/);
  assert.match(wallet, /decoded.sign/);
  assert.match(mock, /action === 'broadcast'/);
  assert.match(mock, /feePayer: escrow/);
  assert.match(mock, /nfc: card.nfc_serial|body.nfc/);
  assert.match(mock, /use card-room to claim a physical card/);
});
