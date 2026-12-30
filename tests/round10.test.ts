import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Keypair } from '@solana/web3.js';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { createNoopSigner, generateSigner, publicKey, signerIdentity } from '@metaplex-foundation/umi';
import { mplCore, transfer } from '@metaplex-foundation/mpl-core';
import { decodeCoreTransfer } from '../src/lib/coreEscrow.ts';
import { buildCoreEscrowTransaction } from './coreEscrowBuild.ts';
import { ownerAgrees } from '../scripts/verify-founder-assets.mjs';

async function buildOwnedTransfer(authority: string, recipient: string) {
  const umi = createUmi('https://api.devnet.solana.com').use(mplCore());
  const signer = createNoopSigner(publicKey(authority));
  umi.use(signerIdentity(signer));
  const asset = generateSigner(umi);
  const builder = transfer(umi, {
    asset: { publicKey: asset.publicKey, owner: publicKey(authority) },
    newOwner: publicKey(recipient),
    authority: signer,
    payer: signer,
  }).setBlockhash('11111111111111111111111111111111');
  return { bytes: umi.transactions.serialize(builder.build(umi)), asset: String(asset.publicKey) };
}

test('real SDK claim and settlement transfers name the signing authority', async () => {
  const custody = Keypair.generate().publicKey.toBase58();
  const alice = Keypair.generate().publicKey.toBase58();
  const escrow = Keypair.generate().publicKey.toBase58();
  const claim = await buildOwnedTransfer(custody, alice);
  const claimDecoded = decodeCoreTransfer(Buffer.from(claim.bytes).toString('base64'));
  assert.equal(claimDecoded.authority, custody);
  assert.equal(claimDecoded.newOwner, alice);

  const settlement = await buildOwnedTransfer(escrow, alice);
  const settled = decodeCoreTransfer(Buffer.from(settlement.bytes).toString('base64'));
  assert.equal(settled.authority, escrow);
  assert.equal(settled.newOwner, alice);

  const deposit = await buildCoreEscrowTransaction({
    rpc: 'https://api.devnet.solana.com',
    asset: Keypair.generate().publicKey.toBase58(),
    owner: alice,
    escrow,
    feePayer: escrow,
  });
  const deposited = decodeCoreTransfer(Buffer.from(deposit).toString('base64'));
  assert.equal(deposited.authority, alice);
  assert.equal(deposited.feePayer, escrow);
});

test('founder ownership accepts an applied deposit still sitting in escrow', () => {
  const custody = 'custody';
  const escrow = 'escrow';
  assert.equal(ownerAgrees({ dbOwner: 'unclaimed', chainOwner: custody, custody, escrow, openDeposit: false }), true);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: 'alice', custody, escrow, openDeposit: false }), true);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, openDeposit: true, depositor: 'alice' }), true);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, appliedDeposit: true, depositor: 'alice' }), true);
  assert.equal(ownerAgrees({ dbOwner: 'bob', chainOwner: escrow, custody, escrow, openDeposit: true, depositor: 'alice' }), false);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, openDeposit: false }), false);
  assert.equal(ownerAgrees({ dbOwner: 'bob', chainOwner: 'bob', custody, escrow, openDeposit: false, settledRecipient: 'bob' }), true);
  assert.equal(ownerAgrees({ dbOwner: 'bob', chainOwner: escrow, custody, escrow, openDeposit: false, settledRecipient: 'bob' }), false);
});

test('browser writes keep canonical mode names', () => {
  const source = readFileSync(new URL('../src/lib/supabase.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /modeToDb/);
  assert.match(source, /hot-take/);
});

test('power-up plays persist a signature before the sponsor broadcasts', () => {
  const wallet = readFileSync(new URL('../src/contexts/PrivyContext.tsx', import.meta.url), 'utf8');
  const hand = readFileSync(new URL('../src/components/PowerupHand.tsx', import.meta.url), 'utf8');
  assert.match(wallet, /signTransaction/);
  assert.doesNotMatch(wallet, /sendRawTransaction/);
  assert.match(hand, /action: 'broadcast'/);
  assert.match(hand, /crypto.randomUUID/);
});

test('expiry uses block height and signature history search', () => {
  const source = readFileSync(new URL('../supabase/functions/_shared/coreVerify.ts', import.meta.url), 'utf8');
  assert.match(source, /getBlockHeight/);
  assert.match(source, /searchTransactionHistory: true/);
  assert.doesNotMatch(source, /getSlot/);
});

test('staging deploy sets and verifies transfers-disabled secrets', () => {
  const source = readFileSync(new URL('../scripts/staging-deploy.sh', import.meta.url), 'utf8');
  assert.match(source, /supabase secrets set/);
  assert.match(source, /supabase secrets list/);
  assert.match(source, /POWERUP_LOCAL_FIXTURE must be unset on staging/);
  assert.match(source, /runtime-config/);
  const deployAt = source.indexOf('functions deploy');
  const listAt = source.indexOf('secrets list');
  assert.ok(listAt > 0 && deployAt > listAt);
});
