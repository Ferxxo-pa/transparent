#!/usr/bin/env node
// Validate 75 founder assets against the physical box manifest.
import { createClient } from '@supabase/supabase-js';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { publicKey } from '@metaplex-foundation/umi';
import { fetchAsset, mplCore } from '@metaplex-foundation/mpl-core';
import { readFileSync } from 'node:fs';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const collection = process.env.POWERUP_COLLECTION;
const manifestPath = process.env.FOUNDER_MANIFEST;
const custody = process.env.FOUNDER_CUSTODY;
const rpc = process.env.SOLANA_RPC ?? 'https://api.devnet.solana.com';
if (!url || !key || !collection || !manifestPath || !custody) {
  console.error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, POWERUP_COLLECTION, FOUNDER_MANIFEST, and FOUNDER_CUSTODY are required');
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (!Array.isArray(manifest) || manifest.length !== 75) {
  console.error('manifest must list 75 physical cards');
  process.exit(1);
}
const supabase = createClient(url, key);
const { data, error } = await supabase.from('powerup_cards').select('id, kind, nfc_serial, mint_address, owner_wallet, chain_status').eq('edition', 'founder');
if (error) {
  console.error(error.message);
  process.exit(1);
}
const rows = data ?? [];
const kinds = { reverse: 0, double: 0, crack: 0 };
const umi = createUmi(rpc).use(mplCore());
let matched = 0;
for (const expected of manifest) {
  const row = rows.find((item) => item.nfc_serial === expected.nfc && item.kind === expected.kind && item.mint_address === expected.mint);
  if (!row || row.chain_status !== 'minted' && row.chain_status !== 'transferred') continue;
  if (expected.kind in kinds) kinds[expected.kind] += 1;
  const asset = await fetchAsset(umi, publicKey(row.mint_address));
  const owner = String(asset.owner);
  const expectedOwner = row.owner_wallet === 'unclaimed' ? custody : row.owner_wallet;
  const collectionOk = String(asset.updateAuthority?.address ?? '') === collection || JSON.stringify(asset).includes(collection);
  if (owner !== expectedOwner || !collectionOk) continue;
  matched += 1;
}
const report = {
  matched,
  kinds,
  ok: matched === 75 && kinds.reverse === 25 && kinds.double === 25 && kinds.crack === 25,
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
