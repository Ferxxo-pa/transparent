#!/usr/bin/env node
// Validate 75 founder assets against the physical box manifest.
import { createClient } from '@supabase/supabase-js';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { publicKey } from '@metaplex-foundation/umi';
import { fetchAsset, mplCore } from '@metaplex-foundation/mpl-core';
import { readFileSync } from 'node:fs';
import { drawForMatch, ownerAgrees, receiptsForMatch } from './ownership.mjs';

export { ownerAgrees };

export function assertUniqueManifest(manifest, rows) {
  if (!Array.isArray(manifest) || manifest.length !== 75) throw new Error('manifest must list 75 physical cards');
  const nfcs = new Set(manifest.map((row) => row.nfc));
  const serials = new Set(manifest.map((row) => row.serial));
  const mints = new Set(manifest.map((row) => row.mint));
  if (nfcs.size !== 75 || serials.size !== 75 || mints.size !== 75) throw new Error('manifest NFC UIDs, serials, and mints must be unique');
  if (rows.length !== 75) throw new Error('database must contain exactly 75 founder cards');
  const ids = new Set(rows.map((row) => row.id));
  const dbSerials = new Set(rows.map((row) => row.serial));
  const dbMints = new Set(rows.map((row) => row.mint_address));
  if (ids.size !== 75 || dbSerials.size !== 75 || dbMints.size !== 75) throw new Error('founder card IDs, serials, and mints must be unique');
  for (const row of [...manifest, ...rows]) {
    const uid = String(row.nfc ?? row.nfc_serial ?? '');
    if (!/^[0-9A-F]{14}$/.test(uid)) throw new Error('NFC UID must be a 7-byte NTAG424 value');
    if (uid.startsWith('BOX') || !uid) throw new Error('placeholder NFC IDs are rejected');
  }
}

const isMain = process.argv[1] && process.argv[1].endsWith('verify-founder-assets.mjs');
if (isMain) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const collection = process.env.POWERUP_COLLECTION;
  const manifestPath = process.env.FOUNDER_MANIFEST;
  const custody = process.env.FOUNDER_CUSTODY;
  const escrow = process.env.POWERUP_ESCROW ?? process.env.SOLANA_SPONSOR_PUBKEY ?? '';
  const rpc = process.env.SOLANA_RPC ?? 'https://api.devnet.solana.com';
  if (!url || !key || !collection || !manifestPath || !custody) {
    console.error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, POWERUP_COLLECTION, FOUNDER_MANIFEST, and FOUNDER_CUSTODY are required');
    process.exit(2);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const supabase = createClient(url, key);
  const { data, error } = await supabase.from('powerup_cards').select('id, serial, kind, nfc_serial, mint_address, owner_wallet, chain_status, sdm_bound').eq('edition', 'founder');
  const deposits = await supabase.from('powerup_receipts').select('id, card_id, player_wallet, accepted, deposit_state, reconciled, match_id, created_at').order('created_at', { ascending: true }).order('id', { ascending: true });
  const draws = await supabase.from('powerup_draws').select('card_id, recipient, transfer_status, transfer_sig, transfer_confirmed_at, match_id, created_at').order('created_at', { ascending: true }).order('match_id', { ascending: true }).order('card_id', { ascending: true });
  const registry = await supabase.from('cards').select('uid_hex, status, card_type').eq('card_type', 'ntag424');
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  const rows = data ?? [];
  try {
    assertUniqueManifest(manifest, rows);
    const active = new Set((registry.data ?? []).filter((row) => row.status !== 'blocked').map((row) => String(row.uid_hex).toUpperCase()));
    for (const row of rows) {
      if (!row.sdm_bound || !active.has(String(row.nfc_serial).toUpperCase())) throw new Error('each founder card needs an active NTAG424 registry entry and SDM binding');
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
  const kinds = { reverse: 0, double: 0, crack: 0 };
  const used = new Set();
  const umi = createUmi(rpc).use(mplCore());
  let matched = 0;
  for (const expected of manifest) {
    const row = rows.find((item) => !used.has(item.id) && item.nfc_serial === expected.nfc && item.serial === expected.serial && item.kind === expected.kind && item.mint_address === expected.mint);
    if (!row || (row.chain_status !== 'minted' && row.chain_status !== 'transferred')) continue;
    used.add(row.id);
    if (expected.kind in kinds) kinds[expected.kind] += 1;
    const asset = await fetchAsset(umi, publicKey(row.mint_address));
    const owner = String(asset.owner);
    const dbOwner = String(row.owner_wallet ?? '');
    let expectedOwner = dbOwner;
    if (dbOwner === 'unclaimed') expectedOwner = custody;
    else if (escrow && dbOwner === escrow) expectedOwner = escrow;
    const matchId = row.match_id ?? (deposits.data ?? []).filter((receipt) => receipt.card_id === row.id).map((receipt) => receipt.match_id).filter(Boolean).at(-1) ?? null;
    const bound = receiptsForMatch(deposits.data ?? [], row.id, matchId);
    if (bound.ambiguous) continue;
    const openReceipt = bound.open;
    const appliedReceipt = bound.applied;
    const openDeposit = Boolean(openReceipt);
    const depositor = String(openReceipt?.player_wallet ?? appliedReceipt?.player_wallet ?? '');
    const settled = drawForMatch(draws.data ?? [], row.id, matchId, dbOwner);
    const appliedDeposit = Boolean(appliedReceipt) && !openDeposit && !settled;
    const collectionAddress = asset.updateAuthority?.type === 'Collection' ? String(asset.updateAuthority.address) : '';
    if (!ownerAgrees({ dbOwner, chainOwner: owner, custody, escrow, openDeposit, appliedDeposit, depositor, settledRecipient: settled?.recipient }) || collectionAddress !== collection) continue;
    matched += 1;
  }
  const report = {
    matched,
    kinds,
    ok: matched === 75 && used.size === 75 && kinds.reverse === 25 && kinds.double === 25 && kinds.crack === 25,
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}
