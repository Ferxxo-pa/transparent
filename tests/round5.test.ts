import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { decodeCoreTransfer } from '../src/lib/coreEscrow.ts';
import { buildCoreEscrowTransaction } from './coreEscrowBuild.ts';
import { assertUniqueManifest } from '../scripts/verify-founder-assets.mjs';

test('a real Core transfer decodes asset, authority, destination, and payer', async () => {
  const owner = Keypair.generate().publicKey.toBase58();
  const asset = Keypair.generate().publicKey.toBase58();
  const escrow = Keypair.generate().publicKey.toBase58();
  const bytes = await buildCoreEscrowTransaction({ rpc: 'https://api.devnet.solana.com', asset, owner, escrow });
  const decoded = decodeCoreTransfer(Buffer.from(bytes).toString('base64'));
  assert.equal(decoded.asset, asset);
  assert.equal(decoded.authority, owner);
  assert.equal(decoded.newOwner, escrow);
  assert.equal(decoded.feePayer, owner);
});

test('founder manifest rejects repeated cards and placeholder UIDs', () => {
  const manifest = Array.from({ length: 75 }, (_, i) => ({ nfc: `nfc-${i % 3}`, serial: `s-${i % 3}`, mint: `m-${i % 3}` }));
  const rows = Array.from({ length: 75 }, (_, i) => ({ id: `id-${i % 3}`, serial: `s-${i % 3}`, mint_address: `m-${i % 3}`, nfc_serial: `BOX01-reverse` }));
  assert.throws(() => assertUniqueManifest(manifest, rows), /unique|UID|placeholder/);
});
