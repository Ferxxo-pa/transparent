import { SUPABASE_ANON_KEY, SUPABASE_FUNCTIONS_URL } from './config';

type TokenReader = () => Promise<string | null>;

let readAccessToken: TokenReader = async () => null;
let currentWallet = '';

export function setGameActionTokenReader(reader: TokenReader | null) {
  readAccessToken = reader ?? (async () => null);
}

export function setGameActionWallet(wallet: string | null) {
  currentWallet = wallet ?? '';
}

export async function callGameAction<T>(body: Record<string, unknown>): Promise<T> {
  if (!SUPABASE_FUNCTIONS_URL) throw new Error('Supabase Functions URL not configured');
  const token = await readAccessToken();
  if (!token && body.action !== 'waitlist_join') throw new Error('player login required');
  const res = await fetch(`${SUPABASE_FUNCTIONS_URL}/game-action`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      apikey: SUPABASE_ANON_KEY,
      'x-privy-token': token ?? '',
    },
    body: JSON.stringify({ ...body, wallet: body.wallet || currentWallet }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((json as { error?: string }).error || `game-action failed (${res.status})`);
  }
  return json as T;
}
