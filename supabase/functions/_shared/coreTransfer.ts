import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { getTransferV1InstructionDataSerializer } from 'npm:@metaplex-foundation/mpl-core@1.2.0';

export const CORE_PROGRAM = 'CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d';

export function decodeCoreTransfer(input: Uint8Array | { accounts?: unknown[]; instructions?: Array<{ programIndex?: number; accountIndexes?: number[]; data?: Uint8Array | number[] }> }): {
  asset: string;
  payer: string;
  authority: string;
  newOwner: string;
  feePayer: string;
} {
  const umi = createUmi('https://api.devnet.solana.com');
  const tx = input instanceof Uint8Array ? umi.transactions.deserialize(input) : null;
  const keys = ((tx?.message.accounts ?? (input as { accounts?: unknown[] }).accounts) ?? []).map((account) => String(account));
  const instructions = tx?.message.instructions ?? (input as { instructions?: Array<{ programIndex?: number; accountIndexes?: number[]; data?: Uint8Array | number[] }> }).instructions ?? [];
  const serializer = getTransferV1InstructionDataSerializer();
  for (const ix of instructions) {
    const program = keys[ix.programIndex ?? -1];
    if (program !== CORE_PROGRAM) continue;
    const data = ix.data instanceof Uint8Array ? ix.data : Uint8Array.from(ix.data ?? []);
    const decoded = serializer.deserialize(data)[0];
    if (decoded.discriminator !== 14) continue;
    const indexes: number[] = ix.accountIndexes ?? [];
    const accounts = indexes.map((index) => keys[index]);
    if (accounts.length < 5) throw new Error('Core TransferV1 is missing account roles');
    const authority = !accounts[3] || accounts[3] === CORE_PROGRAM ? accounts[2]! : accounts[3]!;
    return {
      asset: accounts[0]!,
      payer: accounts[2]!,
      authority,
      newOwner: accounts[4]!,
      feePayer: keys[0]!,
    };
  }
  throw new Error('transaction is not a Core TransferV1');
}
