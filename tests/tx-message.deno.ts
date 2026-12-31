import { assertEquals } from 'https://deno.land/std@0.177.0/testing/asserts.ts';
import { Keypair } from 'npm:@solana/web3.js@1.98.4';
import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { base58 } from 'npm:@metaplex-foundation/umi/serializers';
import { decodeTx, encodeTx, fetchedMessageMatches } from '../supabase/functions/_shared/txMessage.ts';
import { buildCoreEscrowTransaction } from './coreEscrowBuild.ts';

async function preparedTx() {
  const owner = Keypair.generate();
  const escrow = Keypair.generate().publicKey.toBase58();
  const asset = Keypair.generate().publicKey.toBase58();
  const bytes = await buildCoreEscrowTransaction({
    rpc: 'https://api.devnet.solana.com',
    asset,
    owner: owner.publicKey.toBase58(),
    escrow,
    feePayer: escrow,
  });
  return encodeTx(bytes);
}

function fetchedFrom(prepared: string, mutate?: (message: Record<string, unknown>) => void) {
  const tx = decodeTx(prepared);
  const message: Record<string, unknown> = {
    accountKeys: tx.message.accounts.map((account) => String(account)),
    header: {
      numRequiredSignatures: tx.message.header.numRequiredSignatures,
      numReadonlySignedAccounts: tx.message.header.numReadonlySignedAccounts,
      numReadonlyUnsignedAccounts: tx.message.header.numReadonlyUnsignedAccounts,
    },
    recentBlockhash: String(tx.message.blockhash ?? ''),
    instructions: tx.message.instructions.map((ix) => ({
      programIdIndex: ix.programIndex,
      accountKeyIndexes: [...ix.accountIndexes],
      data: base58.deserialize(ix.data)[0],
    })),
    addressTableLookups: [],
  };
  mutate?.(message);
  return { transaction: { message } };
}

Deno.test('fetched message matching requires the transaction header', async () => {
  const prepared = await preparedTx();
  assertEquals(fetchedMessageMatches(prepared, fetchedFrom(prepared)), true);
  assertEquals(fetchedMessageMatches(prepared, fetchedFrom(prepared, (message) => {
    delete message.header;
  })), false);
});

Deno.test('fetched message matching accepts base58 instruction data', async () => {
  const prepared = await preparedTx();
  const fetched = fetchedFrom(prepared);
  const instructions = ((fetched.transaction.message as { instructions: Array<{ data: unknown }> }).instructions);
  assertEquals(typeof instructions[0]?.data, 'string');
  assertEquals(fetchedMessageMatches(prepared, fetched), true);
  const umi = createUmi('https://api.devnet.solana.com');
  assertEquals(umi.transactions.deserialize(Uint8Array.from(atob(prepared), (c) => c.charCodeAt(0))).message.instructions.length > 0, true);
});
