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
