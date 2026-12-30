import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { createNoopSigner, publicKey, signerIdentity } from '@metaplex-foundation/umi';
import { mplCore, transfer } from '@metaplex-foundation/mpl-core';

export async function buildCoreEscrowTransaction(opts: {
  rpc: string;
  asset: string;
  owner: string;
  escrow: string;
  collection?: string | null;
}): Promise<Uint8Array> {
  const umi = createUmi(opts.rpc).use(mplCore());
  const ownerSigner = createNoopSigner(publicKey(opts.owner));
  umi.use(signerIdentity(ownerSigner));
  const builder = transfer(umi, {
    asset: { publicKey: publicKey(opts.asset), owner: publicKey(opts.owner) },
    newOwner: publicKey(opts.escrow),
    authority: ownerSigner,
    payer: ownerSigner,
    ...(opts.collection ? { collection: { publicKey: publicKey(opts.collection) } } : {}),
  }).setBlockhash('11111111111111111111111111111111');
  const built = builder.build(umi);
  return umi.transactions.serialize(built);
}
