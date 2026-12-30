import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { drawRecipient } from '../supabase/functions/_shared/circulation.ts';

test('circulation keeps previous recipients eligible and needs two candidates', () => {
  const roster = ['alice', 'maya', 'rio'];
  const first = drawRecipient(roster, 'alice', 'match:card', 'alice');
  assert.ok(first === 'maya' || first === 'rio');
  const again = drawRecipient(roster, 'maya', 'match:card', 'maya');
  assert.ok(again === 'alice' || again === 'rio');
  assert.equal(drawRecipient(['alice', 'maya'], 'alice', 'seed', 'maya'), null);
});

test('wallet resolver source filters linked accounts to Solana', () => {
  const source = readFileSync(new URL('../supabase/functions/_shared/walletIdentity.ts', import.meta.url), 'utf8');
  assert.match(source, /chain === 'solana'/);
  assert.doesNotMatch(source, /account\.type === 'wallet'/);
  assert.match(source, /POWERUP_LOCAL_FIXTURE/);
});

test('escrow and chain action types include pending and claim', () => {
  const escrow = readFileSync(new URL('../supabase/functions/powerup-escrow/index.ts', import.meta.url), 'utf8');
  const chain = readFileSync(new URL('../supabase/functions/powerup-chain/index.ts', import.meta.url), 'utf8');
  assert.match(escrow, /'pending'/);
  assert.match(chain, /'claim'/);
  assert.match(escrow, /register_play_intent/);
  assert.match(chain, /matchId/);
  assert.match(chain, /leaseOwner/);
});

test('mock claims transfer the existing custody asset', () => {
  const source = readFileSync(new URL('../e2e/mock-backend.ts', import.meta.url), 'utf8');
  assert.match(source, /card\.owner_wallet = wallet/);
  assert.doesNotMatch(source, /powerup_cards\.push\(\{ \.\.\.card/);
  assert.match(source, /match_id: game\.match_id/);
  assert.match(source, /ok: true, receipt/);
  assert.match(source, /drawRecipient/);
});

test('lifecycle script requires match, card, sender, and recipient', () => {
  const source = readFileSync(new URL('../scripts/staging-lifecycle.sh', import.meta.url), 'utf8');
  for (const key of ['MATCH_ID', 'CARD_ID', 'SENDER', 'RECIPIENT', 'STAGE', 'NEXT_MATCH_ID']) {
    assert.match(source, new RegExp(key));
  }
  assert.match(source, /verify-founder-assets/);
});

test('shared round refresh does not copy legacy join_requests', () => {
  const source = readFileSync(new URL('../src/lib/sharedRound.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /joinRequests: game\.join_requests/);
});

test('crack callout shows the authoritative twenty second extension', () => {
  const source = readFileSync(new URL('../src/pages/GamePlayPage.tsx', import.meta.url), 'utf8');
  assert.match(source, /\+20s/);
  assert.doesNotMatch(source, /\+10s/);
});
