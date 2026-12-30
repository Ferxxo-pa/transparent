import { createClient, RealtimeChannel } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, USE_EDGE_GAME_AUTH } from './config';
import { advancePhaseViaEdge, settleGameViaEdge } from './gameAuth';
import { callGameAction } from './gameAction';

// ============================================================
// Supabase Client + Real-Time Helpers
// ============================================================

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ── Database Row Types ──────────────────────────────────────

export interface GameRow {
  id: string;
  room_code: string;
  room_name: string;
  host_wallet: string;
  buy_in_lamports: number;
  status: 'waiting' | 'playing' | 'voting' | 'gameover' | 'cancelled';

  current_question_index: number;
  current_hot_seat_player: string | null;
  question_mode: 'classic' | 'exposer' | 'storyteller' | 'liar' | 'free-for-all' | 'custom' | 'hot-take' | 'ai';
  spice?: 'mild' | 'spicy' | null;
  custom_questions: string[] | null;
  game_phase: string | null;
  current_round: number;
  payout_mode: string | null;
  num_questions: number | null;
  current_pot?: number | null;
  question_options?: string[] | null;
  question_pick_votes?: Record<string, number> | null;
  storyteller_choice?: 'truth' | 'fake' | null;
  game_pda?: string | null;
  current_round_mode?: 'classic' | 'exposer' | 'storyteller' | 'liar' | null;
  liar_wallet?: string | null;
  liar_votes?: Record<string, string> | null;
  used_liar_prompts?: string[] | null;
  storyteller_prompt?: string | null;
  classic_sub_mode?: 'all-or-nothing' | 'chip-away' | null;
  current_question_text?: string | null;
  phase_deadline_at?: string | null;
  used_question_indices?: number[] | null;
  hot_seat_history?: Record<string, string> | null;
  scores?: Record<string, { transparent: number; fake: number; rounds: number; points?: number; fakeRounds?: number; skipped?: boolean }> | null;
  stake_votes?: Record<string, { vote: 'transparent' | 'fake'; stake: number }> | null;
  host_plays?: boolean | null;
  ffa_bag?: string[] | null;
  used_storyteller_prompts?: string[] | null;
  dig_deeper?: Record<string, unknown> | null;
  winning_question_author?: string | null;
  last_round_deltas?: Record<string, number> | null;
  player_credits?: Record<string, number> | null;
  card_uid?: string | null;
  pot_raise?: Record<string, unknown> | null;
  powerup_state?: Record<string, unknown> | null;
  match_id?: string | null;
  room_id?: string | null;
  host_seen_at?: string | null;
  join_requests?: Array<{ wallet: string; name: string }> | null;
  skip_mode?: 'chill' | 'degen' | null;
  rounds_mode?: string | null;
  scored_rounds?: number[] | null;
  created_at: string;
}

export interface PlayerRow {
  id: string;
  game_id: string;
  wallet_address: string;
  display_name: string;
  has_paid: boolean;
  is_ready: boolean;
  joined_at: string;
  joined_round?: number | null;
}

export interface VoteRow {
  match_id?: string | null;
  id: string;
  game_id: string;
  round: number;
  voter_wallet: string;
  vote: 'transparent' | 'fake';
  created_at: string;
}

export interface QuestionSubmissionRow {
  id: string;
  game_id: string;
  match_id?: string | null;
  round: number;
  submitter_wallet: string;
  question_text: string;
  votes: number;
  created_at: string;
}

export interface PredictionRow {
  id: string;
  game_id: string;
  bettor_wallet: string;
  bettor_name: string;
  predicted_winner_wallet: string;
  amount_lamports: number;
  settled: boolean;
  created_at: string;
}

// Reads still accept the legacy aliases. New writes store the canonical mode names.
const modeFromDb = (mode: string): string => {
  if (mode === 'hot-take') return 'exposer';
  if (mode === 'custom') return 'free-for-all';
  return mode;
};

// ── CRUD Helpers ────────────────────────────────────────────

export async function createGameInDB(data: {
  room_code: string;
  room_name: string;
  host_wallet: string;
  buy_in_lamports: number;
  question_mode?: string;
  custom_questions?: string[] | null;
  payout_mode?: string;
  num_questions?: number | null;
  game_pda?: string | null;
  spice?: 'mild' | 'spicy';
  classic_sub_mode?: 'all-or-nothing' | 'chip-away' | null;
  host_plays?: boolean;
  rounds_mode?: string | null;
}): Promise<GameRow> {
  const insertOnce = async (includeSpice: boolean) => {
    const dbData: Record<string, unknown> = { ...data };
    if (!includeSpice) delete dbData.spice;
    const { data: game, error } = await supabase.from('games').insert(dbData).select().single();
    if (error) throw error;
    if (game.question_mode) game.question_mode = modeFromDb(game.question_mode) as GameRow['question_mode'];
    return game as GameRow;
  };
  try {
    return await insertOnce(true);
  } catch (err) {
    const message = typeof err === 'object' && err && 'message' in err
      ? String((err as { message: unknown }).message)
      : String(err);
    if (data.spice && /spice|schema cache|column/i.test(message)) {
      return insertOnce(false);
    }
    throw err;
  }
}

export async function getGameByRoomCode(roomCode: string): Promise<GameRow | null> {
  const { data, error } = await supabase
    .from('games')
    .select('*')
    .eq('room_code', roomCode)
    .single();
  if (error && error.code !== 'PGRST116') throw error; // PGRST116 = not found
  if (data?.question_mode) data.question_mode = modeFromDb(data.question_mode) as GameRow['question_mode'];
  return data ?? null;
}

/** Columns the escrow-hardening migration protects at the DB level — anon
 *  clients cannot write them directly; changes must go through the
 *  advance-phase Edge Function, which verifies a wallet signature. */
const PROTECTED_GAME_COLUMNS = new Set([
  'status',
  'game_phase',
  'current_round',
  'current_question_index',
  'current_hot_seat_player',
  'storyteller_choice',
  'current_round_mode',
  'storyteller_prompt',
  'current_question_text',
  'phase_deadline_at',
  'hot_seat_history',
]);

export async function updateGameStatus(
  gameId: string,
  updates: Partial<GameRow>
) {
  const touchesProtected = Object.keys(updates).some((k) => PROTECTED_GAME_COLUMNS.has(k));
  if (USE_EDGE_GAME_AUTH && touchesProtected) {
    await advancePhaseViaEdge(gameId, updates as Record<string, unknown>);
    return;
  }
  const { error } = await supabase.from('games').update(updates).eq('id', gameId);
  if (error) throw error;
}

export async function addPlayerToDB(data: {
  game_id: string;
  wallet_address: string;
  display_name: string;
  has_paid: boolean;
  joined_round?: number;
}): Promise<PlayerRow> {
  const { data: player, error } = await supabase
    .from('players')
    .upsert(data, { onConflict: 'game_id,wallet_address', ignoreDuplicates: false })
    .select()
    .single();
  if (error) throw error;
  return player;
}

export async function readyUpPlayer(gameId: string, walletAddress: string): Promise<void> {
  const { error } = await supabase
    .from('players')
    .update({ is_ready: true })
    .eq('game_id', gameId)
    .eq('wallet_address', walletAddress);
  if (error) throw error;
}

export async function getPlayersForGame(gameId: string): Promise<PlayerRow[]> {
  const { data, error } = await supabase
    .from('players')
    .select('*')
    .eq('game_id', gameId)
    .order('joined_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function insertVote(data: {
  game_id: string;
  match_id?: string | null;
  round: number;
  voter_wallet: string;
  vote: 'transparent' | 'fake';
}): Promise<VoteRow> {
  const { data: vote, error } = await supabase
    .from('votes')
    .insert(data)
    .select()
    .single();
  if (error) throw error;
  return vote;
}

export async function getVotesForRound(gameId: string, round: number, matchId?: string | null): Promise<VoteRow[]> {
  let query = supabase
    .from('votes')
    .select('*')
    .eq('game_id', gameId)
    .eq('round', round);
  if (matchId) query = query.eq('match_id', matchId);
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

// ── Question Submission Helpers (Hot-Take Mode) ─────────────

export async function submitQuestionToDB(data: {
  game_id: string;
  match_id?: string | null;
  round: number;
  submitter_wallet: string;
  question_text: string;
}): Promise<QuestionSubmissionRow> {
  const { data: question, error } = await supabase
    .from('question_submissions')
    .insert(data)
    .select()
    .single();
  if (error) throw error;
  return question;
}

export async function voteForQuestionInDB(
  questionId: string,
  opts?: { gameId: string; round: number; voter: string },
): Promise<void> {
  if (!opts) throw new Error('question vote requires the game');
  await callGameAction({
    action: 'cast_question_vote',
    gameId: opts.gameId,
    wallet: opts.voter,
    sessionToken: readPlayerSession(opts.gameId),
    round: opts.round,
    questionId,
  });
}

export async function getQuestionVotesForRound(
  gameId: string,
  round: number,
  matchId?: string | null,
): Promise<Record<string, string>> {
  let query = supabase
    .from('question_votes')
    .select('voter_wallet, question_id')
    .eq('game_id', gameId)
    .eq('round', round);
  if (matchId) query = query.eq('match_id', matchId);
  const { data, error } = await query;
  if (error) return {};
  const map: Record<string, string> = {};
  for (const row of data ?? []) {
    map[row.voter_wallet as string] = row.question_id as string;
  }
  return map;
}

export async function putStorytellerSecret(
  gameId: string,
  round: number,
  choice: 'truth' | 'fake',
  wallet: string,
): Promise<void> {
  await callGameAction({
    action: 'put_storyteller_secret',
    gameId,
    wallet,
    sessionToken: readPlayerSession(gameId),
    round,
    choice,
  });
}

const SESSION_PREFIX = 'transparent_player_session_';

export function savePlayerSession(gameId: string, token: string) {
  try { sessionStorage.setItem(`${SESSION_PREFIX}${gameId}`, token); } catch { /* ignore */ }
}

export function readPlayerSession(gameId: string): string | null {
  try { return sessionStorage.getItem(`${SESSION_PREFIX}${gameId}`); } catch { return null; }
}

export function newPlayerSessionToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function issuePlayerSession(
  gameId: string,
  wallet: string,
  token: string,
  previousToken?: string | null,
): Promise<void> {
  await callGameAction({
    action: 'issue_session',
    gameId,
    wallet,
    sessionToken: token,
    previousToken: previousToken ?? null,
  });
}

export async function revealAndScoreStoryteller(gameId: string): Promise<{
  choice: 'truth' | 'fake' | null;
  scores: Record<string, { transparent: number; fake: number; rounds: number; points?: number }>;
  deltas: Record<string, number>;
  scoredRounds: number[];
} | null> {
  const data = await callGameAction<Record<string, unknown> | null>({
    action: 'reveal_and_score_storyteller',
    gameId,
    wallet: '',
    sessionToken: readPlayerSession(gameId),
  }).catch(() => null);
  if (!data || typeof data !== 'object') return null;
  const row = data as {
    choice?: string;
    scores?: Record<string, { transparent: number; fake: number; rounds: number; points?: number }>;
    deltas?: Record<string, number>;
    scored_rounds?: number[];
  };
  return {
    choice: row.choice === 'truth' || row.choice === 'fake' ? row.choice : null,
    scores: row.scores ?? {},
    deltas: row.deltas ?? {},
    scoredRounds: row.scored_rounds ?? [],
  };
}

export async function getLiarRole(gameId: string): Promise<boolean | null> {
  const data = await callGameAction<Record<string, unknown> | null>({
    action: 'get_liar_role',
    gameId,
    wallet: '',
    sessionToken: readPlayerSession(gameId),
  }).catch(() => null);
  if (!data || typeof data !== 'object') return null;
  return Boolean((data as { isLiar?: boolean }).isLiar);
}

export async function startLiarRound(args: {
  gameId: string;
  round: number;
  prompt: string;
  deadline: string | null;
  scores?: unknown;
  ffaBag?: unknown;
  usedPrompts?: string[];
  history?: unknown;
  numQuestions?: number;
  credits?: unknown;
  status?: string;
}): Promise<boolean> {
  try {
    await callGameAction({
      action: 'start_liar_round',
      gameId: args.gameId,
      wallet: '',
      sessionToken: readPlayerSession(args.gameId),
      round: args.round,
      prompt: args.prompt,
      deadline: args.deadline,
      scores: args.scores ?? null,
      ffaBag: args.ffaBag ?? null,
      usedPrompts: args.usedPrompts ?? null,
      history: args.history ?? null,
      numQuestions: args.numQuestions ?? null,
      credits: args.credits ?? null,
      status: args.status ?? null,
    });
    return true;
  } catch {
    return false;
  }
}

export async function castLiarVote(gameId: string, target: string): Promise<Record<string, string> | null> {
  const data = await callGameAction<Record<string, string> | null>({
    action: 'cast_liar_vote',
    gameId,
    wallet: '',
    sessionToken: readPlayerSession(gameId),
    target,
  }).catch(() => null);
  if (!data || typeof data !== 'object') return null;
  return data as Record<string, string>;
}

export async function revealAndScoreLiar(gameId: string): Promise<{
  liar: string;
  scores: Record<string, { transparent: number; fake: number; rounds: number; points?: number }>;
  deltas: Record<string, number>;
  scoredRounds: number[];
  votes: Record<string, string>;
} | null> {
  const data = await callGameAction<Record<string, unknown> | null>({
    action: 'reveal_and_score_liar',
    gameId,
    wallet: '',
    sessionToken: readPlayerSession(gameId),
  }).catch(() => null);
  if (!data || typeof data !== 'object') return null;
  const row = data as {
    liar?: string;
    scores?: Record<string, { transparent: number; fake: number; rounds: number; points?: number }>;
    deltas?: Record<string, number>;
    scored_rounds?: number[];
    votes?: Record<string, string>;
  };
  if (!row.liar) return null;
  return {
    liar: row.liar,
    scores: row.scores ?? {},
    deltas: row.deltas ?? {},
    scoredRounds: row.scored_rounds ?? [],
    votes: row.votes ?? {},
  };
}

export async function getStorytellerChoice(gameId: string, wallet: string): Promise<'truth' | 'fake' | null> {
  const payload = await callGameAction<{ choice?: string }>({
    action: 'get_storyteller_choice',
    gameId,
    wallet,
    sessionToken: readPlayerSession(gameId),
  }).catch(() => null);
  const data = payload?.choice;
  if (data !== 'truth' && data !== 'fake') return null;
  return data;
}

export async function getQuestionsForRound(
  gameId: string,
  round: number,
  matchId?: string | null,
): Promise<QuestionSubmissionRow[]> {
  let query = supabase
    .from('question_submissions')
    .select('*')
    .eq('game_id', gameId)
    .eq('round', round);
  if (matchId) query = query.eq('match_id', matchId);
  const { data, error } = await query.order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// ── Prediction Market Helpers ───────────────────────────────

export async function placePrediction(data: {
  game_id: string;
  bettor_wallet: string;
  bettor_name: string;
  predicted_winner_wallet: string;
  amount_lamports: number;
}): Promise<PredictionRow> {
  const { data: row, error } = await supabase
    .from('predictions')
    .insert(data)
    .select()
    .single();
  if (error) throw error;
  return row;
}

export async function getPredictionsForGame(gameId: string): Promise<PredictionRow[]> {
  const { data, error } = await supabase
    .from('predictions')
    .select('*')
    .eq('game_id', gameId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function settlePredictions(gameId: string): Promise<void> {
  if (USE_EDGE_GAME_AUTH) {
    // Hardened mode: anon cannot update predictions — the settle-game
    // function verifies the host's signature and marks them settled.
    await settleGameViaEdge({ gameId, action: 'settle_predictions' });
    return;
  }
  const { error } = await supabase
    .from('predictions')
    .update({ settled: true })
    .eq('game_id', gameId);
  if (error) throw error;
}

// ── Player Stats ───────────────────────────────────────────

export interface PlayerStatsRow {
  wallet_address: string;
  display_name: string;
  games_played: number;
  sol_won: number;
  sol_lost: number;
  total_transparent_votes: number;
  total_fake_votes: number;
  updated_at: string;
}

export async function getPlayerStats(walletAddress: string): Promise<PlayerStatsRow | null> {
  try {
    const { data, error } = await supabase
      .from('player_stats')
      .select('*')
      .eq('wallet_address', walletAddress)
      .single();
    if (error) return null;
    return data ?? null;
  } catch {
    return null;
  }
}

export async function upsertPlayerStats(
  walletAddress: string,
  displayName: string,
  delta: { games: number; solWon: number; solLost: number; transparentVotes: number; fakeVotes: number },
): Promise<void> {
  try {
    const { data: existing } = await supabase
      .from('player_stats')
      .select('*')
      .eq('wallet_address', walletAddress)
      .single();

    const c = existing ?? { games_played: 0, sol_won: 0, sol_lost: 0, total_transparent_votes: 0, total_fake_votes: 0 };

    await supabase.from('player_stats').upsert({
      wallet_address: walletAddress,
      display_name: displayName,
      games_played: c.games_played + delta.games,
      sol_won: c.sol_won + delta.solWon,
      sol_lost: c.sol_lost + delta.solLost,
      total_transparent_votes: c.total_transparent_votes + delta.transparentVotes,
      total_fake_votes: c.total_fake_votes + delta.fakeVotes,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'wallet_address' });
  } catch (err) {
    console.warn('[stats] upsertPlayerStats failed:', err);
  }
}

// ── Real-Time Subscriptions ─────────────────────────────────

export function subscribeToGame(
  gameId: string,
  onGameChange: (game: GameRow) => void,
  onPlayersChange: (players: PlayerRow[]) => void,
  onVotesChange: (votes: VoteRow[]) => void,
  onQuestionsChange?: (questions: QuestionSubmissionRow[]) => void,
  onPredictionsChange?: (predictions: PredictionRow[]) => void,
  onJoinRequestsChange?: (requests: Array<{ wallet: string; name: string }>) => void,
): RealtimeChannel {
  const channel = supabase
    .channel(`game-${gameId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` },
      (payload) => {
        if (payload.new && typeof payload.new === 'object' && 'id' in payload.new) {
          onGameChange(payload.new as GameRow);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'players', filter: `game_id=eq.${gameId}` },
      async () => {
        // Re-fetch all players on any change for consistency
        const players = await getPlayersForGame(gameId);
        onPlayersChange(players);
      },
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'votes', filter: `game_id=eq.${gameId}` },
      async (payload) => {
        // Re-fetch votes for the current round
        const vote = payload.new as VoteRow;
        const votes = await getVotesForRound(gameId, vote.round, vote.match_id);
        onVotesChange(votes);
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'question_submissions', filter: `game_id=eq.${gameId}` },
      async (payload) => {
        if (!onQuestionsChange) return;
        const q = payload.new as QuestionSubmissionRow;
        if (q.match_id && gameId && q.game_id === gameId) {
          const questions = await getQuestionsForRound(gameId, q.round, q.match_id);
          onQuestionsChange(questions);
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'predictions', filter: `game_id=eq.${gameId}` },
      async () => {
        if (!onPredictionsChange) return;
        const predictions = await getPredictionsForGame(gameId);
        onPredictionsChange(predictions);
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'card_join_requests', filter: `game_id=eq.${gameId}` },
      async () => {
        if (!onJoinRequestsChange) return;
        const { data } = await supabase.from('card_join_requests').select('wallet, name').eq('game_id', gameId);
        onJoinRequestsChange((data ?? []) as Array<{ wallet: string; name: string }>);
      },
    )
    .subscribe(() => {
    });

  return channel;
}

export function unsubscribeFromGame(channel: RealtimeChannel) {
  supabase.removeChannel(channel);
}
