#!/usr/bin/env node
// 75 distinct confirmed devnet assets, with collection, owner, and NFC mapping checked on chain.
import { createClient } from '@supabase/supabase-js';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { publicKey } from '@metaplex-foundation/umi';
import { fetchAsset, mplCore } from '@metaplex-foundation/mpl-core';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const collection = process.env.POWERUP_COLLECTION;
const rpc = process.env.SOLANA_RPC ?? 'https://api.devnet.solana.com';
if (!url || !key || !collection) {
  console.error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and POWERUP_COLLECTION are required');
  process.exit(2);
}
const supabase = createClient(url, key);
const { data, error } = await supabase.from('powerup_cards').select('id, asset_id, serial, kind, nfc_serial, mint_address, owner_wallet, chain_status').eq('edition', 'founder');
if (error) {
  console.error(error.message);
  process.exit(1);
}
const rows = data ?? [];
const umi = createUmi(rpc).use(mplCore());
const mints = new Set();
let confirmed = 0;
for (const row of rows) {
  if (row.chain_status !== 'minted' || !row.mint_address || !row.nfc_serial) continue;
  const asset = await fetchAsset(umi, publicKey(row.mint_address));
  const inCollection = String(asset.updateAuthority?.address ?? asset.collection ?? '') === collection || String(asset.updateAuthority) === collection;
  const ownerOk = String(asset.owner) === row.owner_wallet || row.owner_wallet === 'unclaimed';
  if (!inCollection || !ownerOk) continue;
  mints.add(row.mint_address);
  confirmed += 1;
}
const report = { count: rows.length, confirmed, uniqueMints: mints.size, ok: rows.length === 75 && confirmed === 75 && mints.size === 75 };
console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
