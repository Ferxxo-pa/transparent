// Server-side allowlists for game-action. Client bodies never become raw writes.

export const TABLE_CAPACITY = 10;

export const PROTECTED_GAME_COLUMNS = [
  'host_wallet',
  'status',
  'match_id',
  'scores',
  'player_credits',
  'powerup_state',
  'game_phase',
  'current_round',
  'current_hot_seat_player',
  'scored_rounds',
  'room_id',
] as const;

export const LOBBY_COLUMNS = ['skip_mode', 'question_mode', 'spice'] as const;

export const CREATE_GAME_COLUMNS = [
  'room_name',
  'buy_in_lamports',
  'question_mode',
  'custom_questions',
  'payout_mode',
  'num_questions',
  'game_pda',
  'spice',
  'classic_sub_mode',
  'host_plays',
  'rounds_mode',
] as const;

export const STAT_FIELDS = [
  'games_played',
  'sol_won',
  'sol_lost',
  'total_transparent_votes',
  'total_fake_votes',
] as const;

export const PHASE_ADVANCES: Record<string, string[]> = {
  'submitting-questions': ['voting-question'],
  'voting-question': ['answering'],
  answering: ['cross-exam'],
  'cross-exam': ['voting-honesty', 'storyteller-voting'],
  'storyteller-prep': ['storyteller-telling'],
  'storyteller-telling': ['cross-exam'],
  'storyteller-voting': ['storyteller-reveal'],
  'liar-discuss': ['liar-vote'],
  'host-picking': ['player-voting', 'answering'],
  'player-voting': ['answering'],
  'picking-question': ['answering'],
};

const QUESTION_MODES = new Set(['classic', 'exposer', 'storyteller', 'liar', 'free-for-all', 'custom', 'hot-take']);
const SKIP_MODES = new Set(['chill', 'degen']);
const SPICE = new Set(['mild', 'spicy']);

export function protectedColumnsIn(updates: Record<string, unknown> | null | undefined): string[] {
  if (!updates || typeof updates !== 'object') return [];
  return Object.keys(updates).filter((key) => (PROTECTED_GAME_COLUMNS as readonly string[]).includes(key));
}

export const WAITING_ROOM_CAP = 3;
export const CREATE_RATE_LIMIT = 5;
export const WAITLIST_RATE_LIMIT = 5;
export const RATE_WINDOW_MS = 60_000;
export const MAX_STAKE = 100;
export const MAX_PREDICTION_LAMPORTS = 10_000_000_000;
export const MAX_QUESTION_LENGTH = 240;

export function normalizeWaitlistEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0) return trimmed;
  const local = trimmed.slice(0, at).split('+')[0] ?? '';
  const domain = trimmed.slice(at + 1);
  return `${local}@${domain}`;
}

function headerIp(req: Request, name: string): string {
  return req.headers.get(name)?.split(',')[0]?.trim() ?? '';
}

export function clientIp(req: Request): string {
  const cloudflare = headerIp(req, 'cf-connecting-ip');
  if (cloudflare) return cloudflare;
  const realIp = headerIp(req, 'x-real-ip');
  if (realIp) return realIp;
  const forwarded = req.headers.get('x-forwarded-for') ?? '';
  const hops = forwarded.split(',').map((hop) => hop.trim()).filter(Boolean);
  return hops.at(-1) || 'unknown';
}

export function generateRoomCode(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const value = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  const digits = String(100000 + (value % 900000)).padStart(6, '0');
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}

export function sanitizeCreateGame(game: Record<string, unknown> | null | undefined, hostWallet: string): Record<string, unknown> {
  const source = game ?? {};
  const row: Record<string, unknown> = {};
  for (const key of CREATE_GAME_COLUMNS) {
    if (source[key] !== undefined) row[key] = source[key];
  }
  if (row.question_mode != null && !QUESTION_MODES.has(String(row.question_mode))) {
    throw new Error('unknown question mode');
  }
  if (row.spice != null && !SPICE.has(String(row.spice))) {
    throw new Error('unknown spice');
  }
  row.host_wallet = hostWallet;
  row.status = 'waiting';
  return row;
}

export function sanitizeQuestionText(text: unknown): string {
  const stripped = String(text ?? '').replace(/\p{Cf}/gu, '').trim();
  if (!stripped) throw new Error('question text required');
  if (stripped.length > MAX_QUESTION_LENGTH) throw new Error('question text is too long');
  return stripped;
}

export function sanitizeStake(stake: unknown): number {
  if (typeof stake !== 'number' || !Number.isInteger(stake) || stake < 0 || stake > MAX_STAKE) {
    throw new Error('invalid stake');
  }
  return stake;
}

export function sanitizeLamports(amount: unknown): number {
  const value = Number(amount ?? 0);
  if (!Number.isInteger(value) || value <= 0 || value > MAX_PREDICTION_LAMPORTS) {
    throw new Error('invalid prediction amount');
  }
  return value;
}

export function economyAlreadyOpen(powerupState: unknown, matchId: unknown): boolean {
  if (!powerupState || typeof powerupState !== 'object' || !matchId) return false;
  return (powerupState as { openedMatchId?: unknown }).openedMatchId === matchId;
}

export function economyPlayStarted(opts: {
  currentRound: unknown;
  powerupState: unknown;
}): boolean {
  if (Number(opts.currentRound ?? 0) > 0) return true;
  const plays = opts.powerupState && typeof opts.powerupState === 'object'
    ? (opts.powerupState as { plays?: unknown[] }).plays
    : [];
  return Array.isArray(plays) && plays.length > 0;
}

export function sanitizeLobby(updates: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const source = updates ?? {};
  const blocked = protectedColumnsIn(source);
  if (blocked.length) throw new Error(`protected column: ${blocked[0]}`);
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (!(LOBBY_COLUMNS as readonly string[]).includes(key)) {
      throw new Error(`column not allowed: ${key}`);
    }
  }
  if (source.skip_mode != null) {
    if (!SKIP_MODES.has(String(source.skip_mode))) throw new Error('unknown skip mode');
    row.skip_mode = source.skip_mode;
  }
  if (source.question_mode != null) {
    if (!QUESTION_MODES.has(String(source.question_mode))) throw new Error('unknown question mode');
    row.question_mode = source.question_mode;
  }
  if (source.spice != null) {
    if (!SPICE.has(String(source.spice))) throw new Error('unknown spice');
    row.spice = source.spice;
  }
  if (!Object.keys(row).length) throw new Error('lobby update required');
  return row;
}

export function sanitizeStats(
  wallet: string,
  displayName: unknown,
  stats: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const source = stats ?? {};
  const row: Record<string, unknown> = {
    display_name: typeof displayName === 'string' && displayName.trim() ? displayName.trim().slice(0, 40) : 'player',
    updated_at: new Date().toISOString(),
  };
  for (const key of Object.keys(source)) {
    if (key === 'wallet_address' || key === 'display_name' || key === 'updated_at') continue;
    if (!(STAT_FIELDS as readonly string[]).includes(key)) {
      throw new Error(`stat field not allowed: ${key}`);
    }
    const value = Number(source[key]);
    if (!Number.isFinite(value) || value < 0) throw new Error(`invalid stat: ${key}`);
    row[key] = value;
  }
  row.wallet_address = wallet;
  return row;
}

export function assertJoinAllowed(opts: {
  status: string | null | undefined;
  seatedCount: number;
  alreadySeated: boolean;
  duplicateName: boolean;
}): void {
  if (opts.alreadySeated) return;
  if (opts.status !== 'waiting') throw new Error('this table is not waiting');
  if (opts.seatedCount >= TABLE_CAPACITY) throw new Error('this table is full');
  if (opts.duplicateName) throw new Error('that name is already taken');
}

export function assertPhaseAdvance(from: string | null | undefined, to: string | null | undefined): void {
  const allowed = PHASE_ADVANCES[String(from ?? '')] ?? [];
  if (!to || !allowed.includes(to)) throw new Error('illegal phase advance');
}

export function sanitizeVote(vote: unknown): 'transparent' | 'fake' {
  if (vote === 'transparent' || vote === 'fake') return vote;
  throw new Error('invalid vote');
}

export function sanitizeDisplayName(name: unknown): string {
  const trimmed = String(name ?? 'player').trim().slice(0, 40);
  return trimmed || 'player';
}
