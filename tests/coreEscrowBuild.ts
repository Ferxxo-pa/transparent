import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { createNoopSigner, generateSigner, publicKey, signerIdentity } from '@metaplex-foundation/umi';
import { mplCore, transfer } from '@metaplex-foundation/mpl-core';

export async function buildCoreEscrowTransaction(opts: {
  rpc: string;
  asset: string;
  owner: string;
  escrow: string;
  collection?: string | null;
}): Promise<Uint8Array> {
  const umi = createUmi(opts.rpc).use(mplCore());
  umi.use(signerIdentity(generateSigner(umi)));
  const ownerSigner = createNoopSigner(publicKey(opts.owner));
  const builder = transfer(umi, {
    asset: { publicKey: publicKey(opts.asset), owner: publicKey(opts.owner) },
    newOwner: publicKey(opts.escrow),
    authority: ownerSigner,
    ...(opts.collection ? { collection: { publicKey: publicKey(opts.collection) } } : {}),
  }).setFeePayer(ownerSigner).setBlockhash('11111111111111111111111111111111');
  const built = builder.build(umi);
  return umi.transactions.serialize(built);
}
