// Shared Solana wallet identity for claim, room, approval, and escrow.
// Hosted functions reject test identities. Local fixtures may use e2e tokens
// only when POWERUP_LOCAL_FIXTURE=true.

import { verifyPrivyAccessToken } from './privyAuth.ts';
import nacl from 'npm:tweetnacl@1.0.3';
import bs58 from 'npm:bs58@5.0.0';

export type LinkedAccount = { type?: string; address?: string; chain_type?: string; chainType?: string };

export function solanaLinkedWallet(accounts: LinkedAccount[] | undefined): string {
  const match = (accounts ?? []).find((account) => {
    const chain = account.chain_type ?? account.chainType ?? '';
    return chain === 'solana' && Boolean(account.address);
  });
  return match?.address ?? '';
}

export function localFixtureEnabled(): boolean {
  if (Deno.env.get('POWERUP_LOCAL_FIXTURE') !== 'true') return false;
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

export async function resolveSolanaWallet(opts: {
  token: string;
  wallet: string;
  walletMessage?: string;
  walletSignature?: string;
  requireProof?: boolean;
}): Promise<{ userId: string; wallet: string }> {
  const wallet = opts.wallet.trim();
  if (!wallet) throw new Error('wallet required');
  if (!opts.token) throw new Error('player login required');

  if (opts.token.startsWith('e2e:')) {
    if (!localFixtureEnabled()) throw new Error('player login required');
    return { userId: opts.token.slice(4), wallet };
  }

  const verified = await verifyPrivyAccessToken(opts.token, Deno.env.get('PRIVY_APP_ID') ?? '');
  const secret = Deno.env.get('PRIVY_APP_SECRET') ?? '';
  let linked = '';
  if (secret) {
    const userRes = await fetch(`https://auth.privy.io/api/v1/users/${verified.userId}`, {
      headers: {
        Authorization: `Basic ${btoa(`${Deno.env.get('PRIVY_APP_ID')}:${secret}`)}`,
        'privy-app-id': Deno.env.get('PRIVY_APP_ID') ?? '',
      },
    });
    const user = await userRes.json().catch(() => null) as { linked_accounts?: LinkedAccount[] } | null;
    linked = solanaLinkedWallet(user?.linked_accounts);
  }
  if (!linked) {
    if (opts.requireProof === false) throw new Error('wallet ownership proof required');
    const message = opts.walletMessage ?? '';
    const signature = opts.walletSignature ?? '';
    if (message !== `transparent-wallet:${wallet}` || !signature) throw new Error('wallet ownership proof required');
    const sigBytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
    const ok = nacl.sign.detached.verify(new TextEncoder().encode(message), sigBytes, bs58.decode(wallet));
    if (!ok) throw new Error('wallet ownership proof required');
    linked = wallet;
  }
  if (linked !== wallet) throw new Error('this login does not own that wallet');
  return { userId: verified.userId, wallet: linked };
}
