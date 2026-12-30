import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertUniqueManifest } from '../scripts/verify-founder-assets.mjs';

test('crack stores epoch milliseconds and a real follow-up', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261231200000_audit_round5.sql', import.meta.url), 'utf8');
  assert.match(sql, /extract\(epoch from clock_timestamp\(\)\) \* 1000/);
  assert.match(sql, /the card asks: /);
  assert.match(sql, /'used', jsonb_build_array\(p_wallet\)/);
});

test('founder manifest rejects repeated physical cards', () => {
  const manifest = Array.from({ length: 75 }, (_, i) => ({ nfc: `nfc-${i % 3}`, serial: `s-${i % 3}`, mint: `m-${i % 3}` }));
  const rows = Array.from({ length: 75 }, (_, i) => ({ id: `id-${i % 3}`, serial: `s-${i % 3}`, mint_address: `m-${i % 3}` }));
  assert.throws(() => assertUniqueManifest(manifest, rows), /unique/);
});

test('chain transfer returns a signature and does not write history', () => {
  const source = readFileSync(new URL('../supabase/functions/powerup-chain/index.ts', import.meta.url), 'utf8');
  assert.match(source, /signature/);
  const transfer = source.slice(source.indexOf("body.action === 'transfer'"), source.indexOf('const assetSigner'));
  assert.doesNotMatch(transfer, /powerup_history/);
  assert.doesNotMatch(transfer, /owner_wallet: body.recipient/);
});

test('settle does not invent a chain signature', () => {
  const source = readFileSync(new URL('../supabase/functions/powerup-settle/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /chain-\$\{play.cardId\}/);
});
