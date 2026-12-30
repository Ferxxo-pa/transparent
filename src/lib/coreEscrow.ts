import { VersionedTransaction } from '@solana/web3.js';

export const CORE_PROGRAM = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d';
const TRANSFER_V1 = 14;

export function readEscrowTransaction(serialized: string): VersionedTransaction {
  return VersionedTransaction.deserialize(Buffer.from(serialized, 'base64'));
}

export function decodeCoreTransfer(serialized: string): {
  asset: string;
  collection: string | null;
  payer: string;
  authority: string;
  newOwner: string;
  feePayer: string;
} {
  const tx = readEscrowTransaction(serialized);
  const keys = tx.message.staticAccountKeys.map((key) => key.toBase58());
  const ix = tx.message.compiledInstructions.find((item) => keys[item.programIdIndex] === CORE_PROGRAM);
  if (!ix || ix.data[0] !== TRANSFER_V1) throw new Error('transaction is not a Core TransferV1');
  const accounts = ix.accountKeyIndexes.map((index) => keys[index]);
  if (accounts.length < 7) throw new Error('Core TransferV1 is missing account roles');
  return {
    asset: accounts[0]!,
    collection: accounts[1] === CORE_PROGRAM ? null : accounts[1]!,
    payer: accounts[2]!,
    authority: !accounts[3] || accounts[3] === CORE_PROGRAM ? accounts[2]! : accounts[3]!,
    newOwner: accounts[4]!,
    feePayer: keys[0]!,
  };
}

export function assertEscrowTransfer(serialized: string, opts: { asset: string; owner: string; escrow: string; sponsor?: string }): VersionedTransaction {
  const decoded = decodeCoreTransfer(serialized);
  if (decoded.asset !== opts.asset) throw new Error('play authorization must target the card asset');
  if (decoded.authority !== opts.owner) throw new Error('play authorization must be signed by the owner');
  if (decoded.newOwner !== opts.escrow) throw new Error('play authorization must send the asset to escrow');
  if (decoded.feePayer !== opts.owner && decoded.feePayer !== opts.sponsor) throw new Error('the owner or the sponsor must be the fee payer');
  return readEscrowTransaction(serialized);
}
