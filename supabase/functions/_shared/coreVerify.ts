// Verify a Metaplex Core TransferV1 against the expected asset, signing authority, and destination.
// Recovery searches address history and ignores transfers already consumed by another play.

import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { base58 } from 'npm:@metaplex-foundation/umi/serializers';
import { decodeCoreTransfer } from './coreTransfer.ts';

export type CoreMoveCheck =
  | { ok: true; signature: string }
  | { ok: false; missing?: boolean; failed?: boolean; expired?: boolean; pending?: boolean; rpcError?: boolean; error: string };

function messageOf(fetched: unknown): { accounts?: unknown[]; instructions?: Array<{ programIndex?: number; accountIndexes?: number[]; data?: Uint8Array | number[] }> } | null {
  const row = fetched as { message?: unknown; transaction?: { message?: unknown } } | null;
  const message = row?.message ?? row?.transaction?.message;
  return (message ?? null) as { accounts?: unknown[]; instructions?: Array<{ programIndex?: number; accountIndexes?: number[]; data?: Uint8Array | number[] }> } | null;
}

export async function verifyCoreMove(
  umi: ReturnType<typeof createUmi>,
  signature: string,
  mint: string,
  recipient: string,
  source?: string,
  opts?: { afterUnix?: number },
): Promise<CoreMoveCheck> {
  let status;
  try {
    status = (await umi.rpc.getSignatureStatuses([base58.serialize(signature)], { searchTransactionHistory: true }))?.[0];
  } catch {
    return { ok: false, rpcError: true, error: 'rpc unavailable' };
  }
  if (!status) return { ok: false, missing: true, error: 'transfer signature not found' };
  if (status.error) return { ok: false, failed: true, error: 'transfer failed' };
  if (status.commitment !== 'confirmed' && status.commitment !== 'finalized') {
    return { ok: false, pending: true, error: 'transfer not confirmed' };
  }
  let fetched;
  try {
    fetched = await umi.rpc.getTransaction(base58.serialize(signature));
  } catch {
    return { ok: false, rpcError: true, error: 'rpc unavailable' };
  }
  if (!fetched) return { ok: false, missing: true, error: 'transfer transaction missing' };
  if (fetched.meta?.err) return { ok: false, failed: true, error: 'transfer transaction missing' };
  const blockTime = (fetched as { blockTime?: number | null }).blockTime;
  if (opts?.afterUnix && blockTime && Number(blockTime) < opts.afterUnix) {
    return { ok: false, error: 'confirmed transfer is older than this intent' };
  }
  const message = messageOf(fetched);
  if (!message) return { ok: false, error: 'transfer transaction missing' };
  let decoded;
  try {
    decoded = decodeCoreTransfer(message);
  } catch {
    return { ok: false, error: 'confirmed transaction is not a Core TransferV1' };
  }
  if (decoded.asset !== mint) return { ok: false, error: 'confirmed transfer asset does not match the card' };
  if (decoded.newOwner !== recipient) return { ok: false, error: 'confirmed transfer destination does not match the recipient' };
  if (source && decoded.authority !== source) return { ok: false, error: 'confirmed transfer source does not match the owner' };
  return { ok: true, signature };
}

export async function findCoreMove(
  rpcUrl: string,
  umi: ReturnType<typeof createUmi>,
  mint: string,
  recipient: string,
  source?: string,
  opts?: { afterUnix?: number; consumed?: Set<string>; preparedTx?: string },
): Promise<string | null> {
  if (!opts?.preparedTx) return null;
  let payload: { result?: Array<{ signature?: string; err?: unknown; blockTime?: number | null }> } = {};
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSignaturesForAddress', params: [mint, { limit: 25 }] }),
    });
    if (!res.ok) return null;
    payload = await res.json().catch(() => ({})) as typeof payload;
  } catch {
    return null;
  }
  const { fetchedMessageMatches } = await import('./txMessage.ts');
  for (const row of payload?.result ?? []) {
    if (!row.signature || row.err) continue;
    if (opts?.consumed?.has(row.signature)) continue;
    if (opts?.afterUnix && row.blockTime && row.blockTime < opts.afterUnix) continue;
    const verified = await verifyCoreMove(umi, row.signature, mint, recipient, source, { afterUnix: opts?.afterUnix });
    if (!verified.ok) continue;
    let fetched;
    try {
      fetched = await umi.rpc.getTransaction(base58.serialize(row.signature));
    } catch {
      continue;
    }
    if (!fetchedMessageMatches(opts.preparedTx, fetched)) continue;
    return row.signature;
  }
  return null;
}

export async function blockhashExpired(
  umi: ReturnType<typeof createUmi>,
  lastValidBlockHeight: number | null | undefined,
): Promise<boolean> {
  if (lastValidBlockHeight == null) return false;
  try {
    const height = await umi.rpc.call<number>('getBlockHeight');
    return Number(height) > Number(lastValidBlockHeight);
  } catch {
    return false;
  }
}

export function signedBlockhash(bytes: Uint8Array): string {
  const umi = createUmi('https://api.devnet.solana.com');
  const tx = umi.transactions.deserialize(bytes);
  return String(tx.message.blockhash ?? '');
}
