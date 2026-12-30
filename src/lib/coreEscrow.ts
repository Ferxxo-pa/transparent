import { VersionedTransaction } from '@solana/web3.js';

export const CORE_PROGRAM = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d';

export function readEscrowTransaction(serialized: string): VersionedTransaction {
  return VersionedTransaction.deserialize(Buffer.from(serialized, 'base64'));
}

export function assertEscrowTransfer(serialized: string, opts: { asset: string; owner: string; escrow: string }): VersionedTransaction {
  const tx = readEscrowTransaction(serialized);
  const keys = tx.message.staticAccountKeys.map((key) => key.toBase58());
  if (!keys.includes(CORE_PROGRAM)) throw new Error('play authorization must use Metaplex Core');
  if (!keys.includes(opts.asset)) throw new Error('play authorization must target the card asset');
  if (!keys.includes(opts.owner)) throw new Error('play authorization must be signed by the owner');
  if (!keys.includes(opts.escrow)) throw new Error('play authorization must send the asset to escrow');
  if (keys[0] !== opts.owner) throw new Error('the owner must be the fee payer');
  return tx;
}
