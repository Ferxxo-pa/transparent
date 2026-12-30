import { SUPABASE_ANON_KEY, SUPABASE_FUNCTIONS_URL } from './config';

export interface CardRoomResult {
  ok: boolean;
  action?: 'create' | 'join' | 'rejoin';
  roomCode?: string;
  gameId?: string;
  error?: string;
}

export async function openCardRoom(args: {
  picc?: string;
  cmac?: string;
  savedAt: number;
  wallet: string;
  name?: string;
  dev?: boolean;
  accessToken?: string | null;
}): Promise<CardRoomResult> {
  if (!SUPABASE_FUNCTIONS_URL) throw new Error('Card room is not configured on this build');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    apikey: SUPABASE_ANON_KEY,
  };
  if (args.accessToken) headers['x-privy-token'] = args.accessToken;
  const res = await fetch(`${SUPABASE_FUNCTIONS_URL}/card-room`, {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
  });
  const json = (await res.json().catch(() => ({}))) as CardRoomResult;
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

export function cardKeyDevEnabled(): boolean {
  if (import.meta.env.VITE_CARD_KEY_DEV === 'true' || import.meta.env.VITE_E2E_AUTH === 'true') return true;
  try {
    return new URLSearchParams(window.location.search).get('dev') === '1';
  } catch {
    return false;
  }
}
