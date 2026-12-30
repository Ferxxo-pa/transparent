// Compare prepared and submitted transaction messages, and read signature slot 0.

import { createUmi } from 'npm:@metaplex-foundation/umi-bundle-defaults@0.9.2';
import { base58 } from 'npm:@metaplex-foundation/umi/serializers';

export function decodeTx(serialized: string) {
  const umi = createUmi('https://api.devnet.solana.com');
  return umi.transactions.deserialize(Uint8Array.from(atob(serialized), (c) => c.charCodeAt(0)));
}

export function messagesMatch(prepared: string, submitted: string): boolean {
  const left = decodeTx(prepared).serializedMessage;
  const right = decodeTx(submitted).serializedMessage;
  if (left.length !== right.length) return false;
  return left.every((byte, index) => byte === right[index]);
}

export function slot0Signature(tx: { signatures: Uint8Array[] }): string {
  const raw = tx.signatures[0];
  if (!raw || raw.every((byte) => byte === 0)) return '';
  return base58.deserialize(raw)[0];
}

export function encodeTx(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function accountKey(account: unknown): string {
  if (typeof account === 'string') return account;
  if (account && typeof account === 'object' && 'pubkey' in account) return String((account as { pubkey: unknown }).pubkey);
  return String(account ?? '');
}

function instructionBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (Array.isArray(data)) return Uint8Array.from(data as number[]);
  if (typeof data === 'string') {
    return new TextEncoder().encode(data);
  }
  return new Uint8Array();
}

export function fetchedMessageMatches(prepared: string, fetched: unknown): boolean {
  if (!prepared || !fetched) return false;
  const expected = decodeTx(prepared);
  const row = fetched as { message?: unknown; transaction?: { message?: unknown } };
  const message = (row.message ?? row.transaction?.message ?? null) as {
    accounts?: unknown[];
    accountKeys?: unknown[];
    instructions?: Array<{ programIndex?: number; programIdIndex?: number; accountIndexes?: number[]; accounts?: number[]; data?: unknown }>;
    compiledInstructions?: Array<{ programIdIndex?: number; accountKeyIndexes?: number[]; data?: unknown }>;
    recentBlockhash?: string;
    blockhash?: string;
  } | null;
  if (!message) return false;
  const keys = (message.accounts ?? message.accountKeys ?? []).map(accountKey);
  const expectedKeys = expected.message.accounts.map((account) => String(account));
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) return false;
  const blockhash = String(message.recentBlockhash ?? message.blockhash ?? '');
  if (!blockhash || blockhash !== String(expected.message.blockhash ?? '')) return false;
  const header = (message as { header?: { numRequiredSignatures?: number; numReadonlySignedAccounts?: number; numReadonlyUnsignedAccounts?: number } }).header;
  const expectedHeader = expected.message.header;
  if (header && expectedHeader) {
    if (Number(header.numRequiredSignatures) !== Number(expectedHeader.numRequiredSignatures)) return false;
    if (Number(header.numReadonlySignedAccounts) !== Number(expectedHeader.numReadonlySignedAccounts)) return false;
    if (Number(header.numReadonlyUnsignedAccounts) !== Number(expectedHeader.numReadonlyUnsignedAccounts)) return false;
  }
  const lookups = (message as { addressTableLookups?: unknown[] }).addressTableLookups ?? [];
  const expectedLookups = (expected.message as { addressTableLookups?: unknown[] }).addressTableLookups ?? [];
  if (lookups.length !== expectedLookups.length) return false;
  if (lookups.length && JSON.stringify(lookups) !== JSON.stringify(expectedLookups)) return false;
  const instructions = (message.instructions ?? message.compiledInstructions ?? []) as Array<Record<string, unknown>>;
  const expectedIxs = expected.message.instructions;
  if (instructions.length !== expectedIxs.length) return false;
  return instructions.every((ix, index) => {
    const want = expectedIxs[index]!;
    const programIndex = Number(ix.programIndex ?? ix.programIdIndex);
    const accounts = (ix.accountIndexes ?? ix.accounts ?? ix.accountKeyIndexes ?? []) as number[];
    if (programIndex !== want.programIndex) return false;
    if (accounts.length !== want.accountIndexes.length || accounts.some((value, i) => value !== want.accountIndexes[i])) return false;
    if (typeof ix.data === 'string') return ix.data === String(base58.serialize(want.data as never));
    const data = instructionBytes(ix.data);
    if (data.length !== want.data.length) return false;
    return data.every((byte, i) => byte === want.data[i]);
  });
}
