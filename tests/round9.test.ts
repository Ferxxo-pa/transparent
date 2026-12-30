import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('smoke no longer grants its own table privileges', () => {
  const source = readFileSync(new URL('../scripts/smoke-fresh-game.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^\s*grant /im);
});

test('wallet fixture guard matches hostname exactly', () => {
  const source = readFileSync(new URL('../supabase/functions/_shared/walletIdentity.ts', import.meta.url), 'utf8');
  assert.match(source, /hostname/);
  assert.doesNotMatch(source, /includes\('localhost'\)/);
});

test('claim page prompts for wallet proof only on the proof error', () => {
  const source = readFileSync(new URL('../src/pages/CardClaimPage.tsx', import.meta.url), 'utf8');
  assert.match(source, /wallet ownership proof required/);
  assert.doesNotMatch(source, /wallet ownership proof\|log in/);
  assert.match(source, /tapGeneration/);
});

test('staging deploy supports transfers disabled', () => {
  const source = readFileSync(new URL('../scripts/staging-deploy.sh', import.meta.url), 'utf8');
  assert.match(source, /POWERUP_CHAIN_ENABLED:-false/);
});

test('founder verifier accepts custody, player, and escrow agreement', () => {
  const source = readFileSync(new URL('../scripts/verify-founder-assets.mjs', import.meta.url), 'utf8');
  assert.match(source, /unclaimed/);
  assert.match(source, /escrow/);
});
