import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@solana/web3.js';
import { assertEscrowTransfer } from '../src/lib/coreEscrow.ts';
import { buildCoreEscrowTransaction } from './coreEscrowBuild.ts';

test('the pinned Core builder makes a versioned escrow transfer the owner pays for', async () => {
  const owner = Keypair.generate().publicKey.toBase58();
  const asset = Keypair.generate().publicKey.toBase58();
  const escrow = Keypair.generate().publicKey.toBase58();
  const bytes = await buildCoreEscrowTransaction({
    rpc: 'https://api.devnet.solana.com',
    asset,
    owner,
    escrow,
  });
  const serialized = Buffer.from(bytes).toString('base64');
  const tx = assertEscrowTransfer(serialized, { asset, owner, escrow });
  assert.equal(tx.message.header.numRequiredSignatures, 1);
  assert.equal(tx.message.staticAccountKeys[0]?.toBase58(), owner);
  assert.equal(tx.message.staticAccountKeys[1]?.toBase58(), asset);
  assert.ok(tx.message.staticAccountKeys.some((key) => key.toBase58() === escrow));
  assert.throws(() => assertEscrowTransfer(serialized, { asset, owner, escrow: Keypair.generate().publicKey.toBase58() }), /escrow/);
});
