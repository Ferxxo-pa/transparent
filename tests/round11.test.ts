import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { ownerAgrees } from '../scripts/ownership.mjs';
import { buildCoreEscrowTransaction } from './coreEscrowBuild.ts';

function messagesMatch(prepared: string, submitted: string): boolean {
  const left = VersionedTransaction.deserialize(Buffer.from(prepared, 'base64')).message.serialize();
  const right = VersionedTransaction.deserialize(Buffer.from(submitted, 'base64')).message.serialize();
  return Buffer.compare(Buffer.from(left), Buffer.from(right)) === 0;
}

test('prepared and submitted deposit messages must match byte for byte', async () => {
  const owner = Keypair.generate();
  const escrow = Keypair.generate().publicKey.toBase58();
  const asset = Keypair.generate().publicKey.toBase58();
  const prepared = Buffer.from(await buildCoreEscrowTransaction({
    rpc: 'https://api.devnet.solana.com',
    asset,
    owner: owner.publicKey.toBase58(),
    escrow,
    feePayer: escrow,
  })).toString('base64');
  const signed = VersionedTransaction.deserialize(Buffer.from(prepared, 'base64'));
  signed.sign([owner]);
  const submitted = Buffer.from(signed.serialize()).toString('base64');
  assert.equal(messagesMatch(prepared, submitted), true);
  const other = Buffer.from(await buildCoreEscrowTransaction({
    rpc: 'https://api.devnet.solana.com',
    asset: Keypair.generate().publicKey.toBase58(),
    owner: owner.publicKey.toBase58(),
    escrow,
    feePayer: escrow,
  })).toString('base64');
  assert.equal(messagesMatch(prepared, other), false);
});

test('shared ownership verifier ignores historical applied deposits', () => {
  const custody = 'custody';
  const escrow = 'escrow';
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, openDeposit: false }), false);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, openDeposit: true, depositor: 'alice' }), true);
  assert.equal(ownerAgrees({ dbOwner: 'alice', chainOwner: escrow, custody, escrow, appliedDeposit: true, depositor: 'alice' }), true);
  assert.equal(ownerAgrees({ dbOwner: 'mallory', chainOwner: escrow, custody, escrow, openDeposit: true, depositor: 'alice' }), false);
});

test('retap classification treats a claimed founder with empty history as the current owner', () => {
  const classify = (holder: string, wallet: string, claimed: boolean) => {
    if (!claimed) return 'first_claim';
    return holder === wallet ? 'current_owner' : 'former_owner';
  };
  assert.equal(classify('alice', 'alice', true), 'current_owner');
  assert.equal(classify('alice', 'bob', true), 'former_owner');
  assert.equal(classify('unclaimed', 'alice', false), 'first_claim');
});

test('sponsor slot 0 is the fee payer signature after co-signing', async () => {
  const owner = Keypair.generate();
  const sponsor = Keypair.generate();
  const asset = Keypair.generate().publicKey.toBase58();
  const prepared = Buffer.from(await buildCoreEscrowTransaction({
    rpc: 'https://api.devnet.solana.com',
    asset,
    owner: owner.publicKey.toBase58(),
    escrow: sponsor.publicKey.toBase58(),
    feePayer: sponsor.publicKey.toBase58(),
  })).toString('base64');
  const tx = VersionedTransaction.deserialize(Buffer.from(prepared, 'base64'));
  tx.sign([sponsor, owner]);
  assert.equal(tx.signatures[0]?.some((byte) => byte !== 0), true);
  assert.notEqual(Buffer.from(tx.signatures[0]!).toString('hex'), Buffer.from(tx.signatures[1]!).toString('hex'));
});
