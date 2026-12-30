// Pinned Metaplex Core escrow transfer. The player is the transfer authority and fee payer.
// Umi 0.9 serializes a versioned transaction. Do not rebuild this with transactionBuilder().

import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { createNoopSigner, generateSigner, publicKey, signerIdentity } from 'npm:@metaplex-foundation/umi@0.9.2';
import { mplCore, transfer } from 'npm:@metaplex-foundation/mpl-core@1.2.0';

export const CORE_PROGRAM = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d';

export async function buildCoreEscrowTransaction(opts: {
  rpc: string;
  asset: string;
  owner: string;
  escrow: string;
  collection?: string | null;
  feePayer?: string | null;
  blockhash?: string | null;
}): Promise<Uint8Array> {
  const umi = createUmi(opts.rpc).use(mplCore());
  const ownerSigner = createNoopSigner(publicKey(opts.owner));
  const feePayer = opts.feePayer ? createNoopSigner(publicKey(opts.feePayer)) : ownerSigner;
  umi.use(signerIdentity(feePayer));
  const builder = transfer(umi, {
    asset: { publicKey: publicKey(opts.asset), owner: publicKey(opts.owner) },
    newOwner: publicKey(opts.escrow),
    authority: ownerSigner,
    payer: feePayer,
    ...(opts.collection ? { collection: { publicKey: publicKey(opts.collection) } } : {}),
  });
  const built = opts.blockhash
    ? builder.setBlockhash(opts.blockhash).build(umi)
    : await builder.buildWithLatestBlockhash(umi);
  return umi.transactions.serialize(built);
}

export function transactionMentions(bytes: Uint8Array, address: string): boolean {
  const umi = createUmi('https://api.devnet.solana.com');
  umi.use(signerIdentity(generateSigner(umi)));
  const tx = umi.transactions.deserialize(bytes);
  const keys = tx.message.accounts ?? [];
  return keys.map(String).includes(address);
}
