import { Keypair } from '@solana/web3.js';

export interface E2ESession {
  userId: string;
  displayName: string;
  secretKey: number[];
  publicKey: string;
}

const KEY = 'transparent_e2e_session';

export function isE2EAuth(): boolean {
  return import.meta.env.VITE_E2E_AUTH === 'true';
}

export function readE2ESession(): E2ESession | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) as E2ESession : null;
  } catch {
    return null;
  }
}

export function writeE2ESession(session: E2ESession) {
  localStorage.setItem(KEY, JSON.stringify(session));
}

export function clearE2ESession() {
  localStorage.removeItem(KEY);
}

export function createE2ESession(label: string): E2ESession {
  const kp = Keypair.generate();
  const session: E2ESession = {
    userId: `e2e:${label}:${kp.publicKey.toBase58().slice(0, 8)}`,
    displayName: label,
    secretKey: Array.from(kp.secretKey),
    publicKey: kp.publicKey.toBase58(),
  };
  writeE2ESession(session);
  return session;
}

export function keypairFromSession(session: E2ESession): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(session.secretKey));
}
