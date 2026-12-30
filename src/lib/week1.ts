/** Week 1 economy: coins, raise-the-pot, power-up cards, card-key rooms. */

/** In-game currency. Rename here and the copy follows. No cash value. */
export const CURRENCY = {
  name: 'Tokens',
  ticker: 'tokens',
  starting: 100,
} as const;
export const STARTING_COINS = CURRENCY.starting;

export function formatTokens(amount: number): string {
  return `${amount} ${CURRENCY.ticker}`;
}
/** Pay-to-skip cost. Set to 0 to make skipping free. */
export const SKIP_COST = 10;
export const HIGHLIGHT_COST = 10;
export const CRACK_COST = 10;
export const RAISE_COST = 20;
export const COUNTER_COST = 20;
export const OFFER_STEP = 20;
export const POT_CAP = 60;
export const DOUBLE_COST = 20;
export const BASE_SKIP_COST = SKIP_COST;
export const MAX_RAISES = 3;
export const DEFAULT_SKIP_MODE: SkipMode = 'degen';
export const CIRCULATION_REVEAL_MS = 3000;
export const HOST_ABANDON_MS = 90_000;
export const TAP_TTL_MS = 30_000;
export const POWERUP_MAX_PER_ROUND = 1;
export const POWERUP_MAX_PER_GAME = 2;

export type PowerupKind = 'reverse' | 'double' | 'crack';

export interface PowerupCard {
  id: string;
  serial: string;
  kind: PowerupKind;
  ownerWallet: string;
  edition: string;
  gamesPlayed: number;
  tablesPlayed: number;
  uses: number;
  mintAddress?: string | null;
  chainStatus?: string | null;
}

export interface PowerupPlay {
  cardId: string;
  playerWallet: string;
  round: number;
  kind: PowerupKind;
}

export type SkipMode = 'chill' | 'degen';

export interface PotRaise {
  skipCost: number;
  bounty: number;
  raises: number;
  status: 'open' | 'closed';
  /** Who funded the bounty. Never rendered. Game-paid Double It is not stored here. */
  escrow: Record<string, number>;
  gamePaid?: number;
}

export function pointsLabel(points: number): string {
  const n = Number.isFinite(points) ? points : 0;
  return `${n} ${Math.abs(n) === 1 ? 'pt' : 'pts'}`;
}

export function tiedLeaders(
  rows: { id: string; points: number; honesty: number }[],
): boolean {
  if (rows.length < 2) return false;
  const top = rows[0]!;
  return rows.some((row, i) => i > 0 && row.points === top.points && row.honesty === top.honesty)
    && rows.filter((row) => row.points === top.points && row.honesty === top.honesty).length > 1;
}

export function gameOverTitle(winnerName: string, tied: boolean): string {
  if (tied) return "it's a tie.";
  return `${(winnerName || 'nobody').toLowerCase()} wins.`;
}

export function eligibleQuestionVoters(
  players: { id: string; joinedRound?: number }[],
  hotSeatId: string | null | undefined,
  currentRound: number,
  hostWallet?: string | null,
  hostPlays?: boolean,
): { id: string }[] {
  return players.filter((p) => {
    if (p.id === hotSeatId) return false;
    if (hostPlays === false && hostWallet && p.id === hostWallet) return false;
    return (p.joinedRound ?? 0) <= currentRound;
  });
}

export function questionVoteLabel(voted: number, eligible: number): string {
  const denom = Math.max(eligible, 0);
  const num = Math.min(Math.max(voted, 0), denom);
  return `${num}/${denom} voted`;
}

export function liarCaughtLabel(caught: number, voters: number): string {
  if (voters <= 0) return 'no votes cast.';
  return `${caught}/${voters} caught them`;
}

export function coinsOf(coins: Record<string, number> | undefined, wallet: string): number {
  return coins?.[wallet] ?? STARTING_COINS;
}

export function addCoins(
  coins: Record<string, number> | undefined,
  wallet: string,
  delta: number,
): Record<string, number> {
  const next = { ...(coins ?? {}) };
  next[wallet] = Math.max(0, coinsOf(coins, wallet) + delta);
  return next;
}

export function freshCoins(playerIds: string[]): Record<string, number> {
  return Object.fromEntries(playerIds.map((id) => [id, STARTING_COINS]));
}

export function emptyRaise(): PotRaise {
  return { skipCost: SKIP_COST, bounty: 0, raises: 0, status: 'open', escrow: {} };
}

export function offerCoins(opts: {
  raise: PotRaise;
  coins: Record<string, number>;
  wallet: string;
  amount: number;
  hotSeat: string;
}): { ok: true; raise: PotRaise; coins: Record<string, number> } | { ok: false; error: string } {
  const amount = Math.floor(opts.amount);
  if (opts.raise.status !== 'open') return { ok: false, error: 'this raise is closed' };
  if (opts.wallet === opts.hotSeat) return { ok: false, error: 'the hot seat cannot offer' };
  if (opts.raise.raises >= MAX_RAISES) return { ok: false, error: 'three raises is the cap' };
  if (amount !== OFFER_STEP) return { ok: false, error: 'each offer is 20' };
  if (opts.raise.bounty + amount > POT_CAP) return { ok: false, error: 'the pot caps at 60' };
  if (coinsOf(opts.coins, opts.wallet) < amount) return { ok: false, error: 'not enough tokens' };
  const coins = addCoins(opts.coins, opts.wallet, -amount);
  const escrow = { ...opts.raise.escrow, [opts.wallet]: (opts.raise.escrow[opts.wallet] ?? 0) + amount };
  const bounty = opts.raise.bounty + amount;
  return {
    ok: true,
    coins,
    raise: {
      ...opts.raise,
      bounty,
      raises: opts.raise.raises + 1,
      skipCost: Math.max(opts.raise.skipCost, bounty),
      escrow,
    },
  };
}

export function refundRaise(raise: PotRaise, coins: Record<string, number>): Record<string, number> {
  let next = { ...coins };
  for (const [wallet, amount] of Object.entries(raise.escrow)) {
    next = addCoins(next, wallet, amount);
  }
  return next;
}

export function takeBounty(opts: {
  raise: PotRaise;
  coins: Record<string, number>;
  hotSeat: string;
}): { raise: PotRaise; coins: Record<string, number> } {
  return {
    coins: addCoins(opts.coins, opts.hotSeat, opts.raise.bounty),
    raise: { ...emptyRaise(), status: 'closed' },
  };
}

export function declineBounty(opts: {
  raise: PotRaise;
  coins: Record<string, number>;
}): { raise: PotRaise; coins: Record<string, number> } {
  return {
    coins: refundRaise(opts.raise, opts.coins),
    raise: { ...emptyRaise(), status: 'closed' },
  };
}

export function payToSkip(opts: {
  raise: PotRaise;
  coins: Record<string, number>;
  hotSeat: string;
  free?: boolean;
}): { ok: true; raise: PotRaise; coins: Record<string, number> } | { ok: false; error: string } {
  let cost = opts.free ? 0 : (opts.raise.bounty > 0 ? opts.raise.bounty : SKIP_COST);
  if (cost > 0 && coinsOf(opts.coins, opts.hotSeat) < cost) cost = 0;
  const refunded = refundRaise(opts.raise, opts.coins);
  return {
    ok: true,
    coins: addCoins(refunded, opts.hotSeat, -cost),
    raise: { ...emptyRaise(), status: 'closed' },
  };
}

export function doubleOffer(opts: {
  raise: PotRaise;
  coins: Record<string, number>;
  wallet: string;
}): { ok: true; raise: PotRaise; coins: Record<string, number> } | { ok: false; error: string } {
  if (opts.raise.bounty !== OFFER_STEP) return { ok: false, error: 'double it only when the pot is 20' };
  if ((opts.raise.gamePaid ?? 0) > 0) return { ok: false, error: 'the pot is already doubled' };
  const bounty = opts.raise.bounty + OFFER_STEP;
  return {
    ok: true,
    coins: { ...opts.coins },
    raise: {
      ...opts.raise,
      bounty,
      skipCost: bounty,
      gamePaid: OFFER_STEP,
    },
  };
}

export function reverseTarget(opts: {
  hotSeat: string;
  author?: string | null;
  players: { id: string }[];
}): string | null {
  if (opts.author && opts.author !== opts.hotSeat) return opts.author;
  return opts.players.find((p) => p.id !== opts.hotSeat)?.id ?? null;
}

export function cardPlayable(opts: {
  kind: PowerupKind;
  phase: string;
  bounty: number;
  roster?: number;
}): boolean {
  if ((opts.roster ?? 3) < 3) return false;
  if (opts.kind === 'double') return opts.phase === 'answering' && opts.bounty === OFFER_STEP;
  if (opts.kind === 'crack') return ['cross-exam', 'storyteller-telling', 'liar-discuss'].includes(opts.phase);
  if (opts.kind === 'reverse') return opts.phase === 'answering';
  return false;
}

export function playReceiptKey(gameId: string, cardId: string, wallet: string, round: number, matchId = ''): string {
  return `${gameId}:${matchId}:${cardId}:${wallet}:${round}`;
}

export function shouldRetryPlay(existingReceipt: string | null | undefined): boolean {
  return !existingReceipt;
}

export function drawRecipient(opts: {
  roster: string[];
  playedBy: string;
  seed: string;
}): string | null {
  const pool = opts.roster.filter((id) => id && id !== opts.playedBy);
  if (!pool.length) return null;
  let hash = 2166136261;
  for (let i = 0; i < opts.seed.length; i += 1) {
    hash ^= opts.seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return pool[Math.abs(hash) % pool.length] ?? null;
}

export function cardBlurb(kind: PowerupKind): string {
  if (kind === 'reverse') return 'Send the question back.';
  if (kind === 'double') return 'Double the coin offer.';
  return 'A surprise follow-up.';
}

export function cardPlayLine(card: PowerupCard): string {
  const name = card.kind === 'double' ? 'DOUBLE IT' : card.kind === 'crack' ? 'CRACK THE GLASS' : 'REVERSE';
  return `${name} #${card.serial} · ${cardBlurb(card.kind)} · After this game, a random other player becomes its new owner.`;
}

export function tapHeadline(state: 'first' | 'hand' | 'moved', holderName?: string, games = 0, tables = 0): string {
  if (state === 'first') return "You're the first finder";
  if (state === 'hand') return 'In your hand';
  return `Currently with ${holderName || 'another player'} · ${games} games · ${tables} tables`;
}

export function cardHistoryLine(card: PowerupCard): string {
  const verb = card.kind === 'reverse' ? 'reversals' : card.kind === 'double' ? 'doubles' : 'cracks';
  const name = card.kind === 'double' ? 'DOUBLE IT' : card.kind === 'crack' ? 'CRACK THE GLASS' : 'REVERSE';
  return `${name} #${card.serial} · ${card.gamesPlayed} games · ${card.tablesPlayed} tables · ${card.uses} ${verb}`;
}

export function canPlayPowerup(opts: {
  plays: PowerupPlay[];
  wallet: string;
  round: number;
}): boolean {
  const mine = opts.plays.filter((p) => p.playerWallet === opts.wallet);
  if (mine.length >= POWERUP_MAX_PER_GAME) return false;
  if (mine.some((p) => p.round === opts.round)) return false;
  return true;
}

export function circulateCard(opts: {
  card: PowerupCard;
  playedBy: string;
  table: string[];
  random?: () => number;
}): PowerupCard {
  const others = opts.table.filter((id) => id && id !== opts.playedBy);
  const pool = others.length ? others : opts.table.filter((id) => id !== opts.playedBy);
  const drawn = opts.random
    ? (pool.length ? pool[Math.floor(opts.random() * pool.length)]! : opts.card.ownerWallet)
    : (drawRecipient({ roster: opts.table, playedBy: opts.playedBy, seed: `${opts.card.id}:${opts.playedBy}` }) ?? opts.card.ownerWallet);
  const pick = drawn;
  return {
    ...opts.card,
    ownerWallet: pick === opts.playedBy ? (pool[0] ?? opts.card.ownerWallet) : pick,
    gamesPlayed: opts.card.gamesPlayed + 1,
    tablesPlayed: opts.card.tablesPlayed + 1,
    uses: opts.card.uses + 1,
  };
}

export function tapFresh(savedAt: number, now = Date.now()): boolean {
  return now - savedAt <= TAP_TTL_MS && now >= savedAt;
}

export function decideCardRoom(opts: {
  openRoomCode: string | null;
  openStatus: string | null;
}): 'create' | 'join' | 'rejoin' | 'closed' {
  if (!opts.openRoomCode) return 'create';
  if (opts.openStatus === 'waiting') return 'join';
  if (opts.openStatus === 'playing' || opts.openStatus === 'voting') return 'rejoin';
  return 'create';
}

export function starterCards(ownerWallet: string, serialBase: number): PowerupCard[] {
  const kinds: PowerupKind[] = ['reverse', 'double', 'crack'];
  return kinds.map((kind, i) => ({
    id: `${ownerWallet.slice(0, 8)}-${kind}`,
    serial: String(serialBase + i).padStart(4, '0'),
    kind,
    ownerWallet,
    edition: 'first',
    gamesPlayed: 0,
    tablesPlayed: 0,
    uses: 0,
    mintAddress: null,
    chainStatus: 'pending',
  }));
}
