import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import {
  MEMO_PROGRAM_ID,
  assertAssetAuthorization,
  buildCoreEscrowTransfer,
  readAuthorization,
  serializeAuthorization,
} from '../src/lib/powerupAuth.ts';

test('play authorization targets the Core asset and rejects a memo', () => {
  const asset = Keypair.generate().publicKey.toBase58();
  const owner = Keypair.generate().publicKey.toBase58();
  const escrow = Keypair.generate().publicKey.toBase58();
  const tx = buildCoreEscrowTransfer({ asset, owner, escrow });
  tx.feePayer = new PublicKey(owner);
  tx.recentBlockhash = Keypair.generate().publicKey.toBase58();
  assertAssetAuthorization(tx, asset);
  const roundTrip = readAuthorization(serializeAuthorization(tx), asset);
  assert.equal(roundTrip.instructions[0]?.keys[0]?.pubkey.toBase58(), asset);

  const memo = new Transaction().add(new TransactionInstruction({
    keys: [],
    programId: MEMO_PROGRAM_ID,
    data: Buffer.from('authorize:receipt'),
  }));
  assert.throws(() => assertAssetAuthorization(memo, asset), /memo/);
  assert.throws(() => assertAssetAuthorization(tx, Keypair.generate().publicKey.toBase58()), /card asset/);
});
