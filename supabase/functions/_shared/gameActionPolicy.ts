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
  'room_code',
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

export function sanitizeCreateGame(game: Record<string, unknown> | null | undefined, hostWallet: string): Record<string, unknown> {
  const source = game ?? {};
  const row: Record<string, unknown> = {};
  for (const key of CREATE_GAME_COLUMNS) {
    if (source[key] !== undefined) row[key] = source[key];
  }
  if (typeof row.room_code !== 'string' || !String(row.room_code).trim()) {
    throw new Error('room code required');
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
