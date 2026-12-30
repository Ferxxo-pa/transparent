import { PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';

/** Metaplex Core. Play authorization must target this program and the card asset. */
export const CORE_PROGRAM_ID = new PublicKey('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d');
export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

/** Core TransferV1 discriminator. */
const TRANSFER_V1 = 14;

export function buildCoreEscrowTransfer(opts: {
  asset: string;
  owner: string;
  escrow: string;
  collection?: string | null;
}): Transaction {
  const keys = [
    { pubkey: new PublicKey(opts.asset), isSigner: false, isWritable: true },
    { pubkey: new PublicKey(opts.owner), isSigner: true, isWritable: false },
    { pubkey: new PublicKey(opts.escrow), isSigner: false, isWritable: false },
  ];
  if (opts.collection) {
    keys.push({ pubkey: new PublicKey(opts.collection), isSigner: false, isWritable: false });
  }
  return new Transaction().add(new TransactionInstruction({
    programId: CORE_PROGRAM_ID,
    keys,
    data: Buffer.from([TRANSFER_V1, 0]),
  }));
}

export function assertAssetAuthorization(tx: Transaction, asset: string): void {
  if (!tx.instructions.length) throw new Error('play authorization is empty');
  if (tx.instructions.every((ix) => ix.programId.equals(MEMO_PROGRAM_ID))) {
    throw new Error('play authorization cannot be a memo');
  }
  const assetKey = new PublicKey(asset);
  const targetsAsset = tx.instructions.some((ix) =>
    ix.programId.equals(CORE_PROGRAM_ID) && ix.keys.some((key) => key.pubkey.equals(assetKey)),
  );
  if (!targetsAsset) throw new Error('play authorization must target the card asset');
}

export function serializeAuthorization(tx: Transaction): string {
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

export function readAuthorization(serialized: string, asset: string): Transaction {
  const tx = Transaction.from(Buffer.from(serialized, 'base64'));
  assertAssetAuthorization(tx, asset);
  return tx;
}
