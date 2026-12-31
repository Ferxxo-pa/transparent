import React, { createContext, useContext, useState, useRef, useCallback, useEffect, ReactNode } from 'react';
import { PublicKey } from '@solana/web3.js';
import { usePrivyWallet } from './PrivyContext';
import { RealtimeChannel } from '@supabase/supabase-js';
import { GameState, Player, QuestionMode, GamePhase, SubmittedQuestion, PayoutMode, ClassicSubMode, calculateSplitPayouts } from '../types/game';
import { pickQuestionIndex, questionText, type SpiceSetting } from '../lib/spice';
import {
  addCredits,
  alreadyScoredRound,
  applyClassicHonestyScore,
  applyExposerWriterBonus,
  applyHighlightSpend,
  canSubmitExposerQuestion,
  creditsOf,
  dealFromBag,
  markRoundScored,
  DIG_DEEPER_COST,
  EXPOSER_WRITER_CREDITS,
  pickEscalatedQuestionIndex,
  pickStorytellerPrompt,
  pickLiarPrompt,
  canCastLiarVote,
  resolvedRoundCount,
  roundMultiplier,
  STARTER_PLAY_CREDITS,
  eligibleVoterCount,
  lateJoinRound,
  assignTableAlias,
  isGenericPlayerName,
} from '../lib/gameDesign';
import {
  canPlayPowerup,
  circulateCard,
  declineBounty,
  doubleOffer,
  emptyRaise,
  freshCoins,
  offerCoins,
  payToSkip,
  reverseTarget,
  starterCards,
  takeBounty,
  type PowerupCard,
  type PowerupPlay,
  type PotRaise,
} from '../lib/week1';
import { canApplyRoomRefresh } from '../lib/roomRefresh';
import { solStakesAllowed } from '../lib/config';
import {
  activeRoundMode,
  historyWith,
  mapQuestions,
  nextHotSeatId,
  phaseDeadlineIso,
  remainingSeconds,
  sharedFieldsFromRow,
} from '../lib/sharedRound';
import {
  createGameInDB,
  getGameByRoomCode,
  updateGameStatus,
  addPlayerToDB,
  getPlayersForGame,
  insertVote,
  getVotesForRound,
  submitQuestionToDB,
  voteForQuestionInDB,
  readyUpPlayer,
  placePrediction as placePredictionInDB,
  getPredictionsForGame,
  settlePredictions,
  subscribeToGame,
  unsubscribeFromGame,
  upsertPlayerStats,
  getQuestionsForRound,
  getQuestionVotesForRound,
  putStorytellerSecret,
  getStorytellerChoice,
  getLiarRole,
  startLiarRound,
  castLiarVote as castLiarVoteRpc,
  revealAndScoreLiar,
  issuePlayerSession,
  newPlayerSessionToken,
  readPlayerSession,
  revealAndScoreStoryteller,
  savePlayerSession,
  GameRow,
  PlayerRow,
  VoteRow,
  QuestionSubmissionRow,
  PredictionRow,
  supabase,
} from '../lib/supabase';
import { SUPABASE_FUNCTIONS_URL } from '../lib/config';
import {
  createGameOnChain,
  joinGameOnChainWithAmount,
  distributeOnChain,
  deriveGamePDA,
  WalletAdapter,
} from '../lib/anchor';
import {
  buyInViaMagicBlock,
  distributeViaMagicBlock,
} from '../lib/magicblock';
import {
  createGameEscrow,
  joinGameEscrow,
  distributeEscrow,
  refundPlayerEscrow,
  cancelGameEscrow,
  deriveGamePDA as deriveEscrowGamePDA,
} from '../lib/anchor-escrow';
import { USE_ESCROW, USE_EDGE_GAME_AUTH } from '../lib/config';
import { setGameAuthSigner, settleGameViaEdge } from '../lib/gameAuth';
import { callGameAction, setGameActionTokenReader, setGameActionWallet } from '../lib/gameAction';
import { errorMessage } from '../lib/errors';

// ============================================================
// Game Context — Real multiplayer via Supabase + Solana
// ============================================================

interface GameContextType {
  gameState: GameState | null;
  loading: boolean;
  error: string | null;
  refreshError: string | null;
  predictions: PredictionRow[];
  predictionPot: number; // total lamports in prediction pot
  createGame: (buyIn: number, roomName: string, questionMode?: QuestionMode, customQuestions?: string[], playerName?: string, payoutMode?: PayoutMode, numQuestions?: number, classicSubMode?: ClassicSubMode, spice?: SpiceSetting, hostPlays?: boolean) => Promise<boolean>;
  playDigDeeper: () => Promise<void>;
  endGrilling: () => Promise<void>;
  lockVotes: () => Promise<void>;
  boostQuestion: (questionId: string) => Promise<void>;
  skipQuestion: () => Promise<void>;
  bidOnQuestion: (questionId: string, amount: number) => Promise<void>;
  castStakeVote: (vote: 'transparent' | 'fake', stakeAmount: number) => Promise<void>;
  joinGame: (roomCode: string, playerName?: string) => Promise<boolean>;
  startGame: () => Promise<boolean>;
  castVote: (vote: 'transparent' | 'fake') => Promise<void>;
  submitQuestion: (text: string) => Promise<void>;
  voteForQuestion: (questionId: string) => Promise<boolean>;
  advanceHotTakePhase: () => Promise<void>;
  selectWinner: (playerId: string) => void;
  distributeWinnings: (winnerWallet: string) => Promise<void>;
  distributePredictions: (winnerWallet: string) => Promise<void>;
  forceAdvanceRound: () => Promise<void>;
  hostPickQuestion: (question: string, index: number) => Promise<void>;
  voteForQuestionOption: (optionIndex: number) => Promise<void>;
  raisePot: (amount: number) => Promise<void>;
  offerAnswer: (amount: number) => Promise<void>;
  takeOffer: () => Promise<void>;
  declineOffer: () => Promise<void>;
  playPowerup: (cardId: string, accepted?: { powerup_state?: GameState['powerupState']; hot_seat?: string | null; pot_raise?: PotRaise | null; dig_deeper?: GameState['digDeeper'] }) => Promise<void>;
  circulatePowerups: () => Promise<void>;
  requestCardJoin: (roomCode: string, name?: string) => Promise<boolean>;
  approveCardJoin: (wallet: string) => Promise<void>;
  setSkipMode: (mode: 'chill' | 'degen') => Promise<void>;
  setQuestionMode: (mode: QuestionMode) => Promise<void>;
  setRoomSpice: (spice: SpiceSetting) => Promise<void>;
  rematchGame: () => Promise<void>;
  sendQuestionsToVote: (questions: string[], indices: number[]) => Promise<void>;
  endGameNow: () => Promise<void>;
  readyUp: () => Promise<void>;
  leaveGame: () => Promise<void>;
  requestLeave: () => void;
  storytellerChoose: (choice: 'truth' | 'fake') => Promise<void>;
  storytellerAdvance: () => Promise<void>;
  castLiarVote: (targetWallet: string) => Promise<void>;
  liarAdvance: () => Promise<void>;
  leaveRequests: string[];
  approveLeave: (playerWallet: string) => Promise<void>;
  refreshPlayers: () => Promise<void>;
  pollGameState: () => Promise<void>;
  resetGame: () => void;
  simulateAutoPlay: () => void;
  setWalletAdapter: (adapter: WalletAdapter | null) => void;
  placePrediction: (predictedWallet: string, amountSol: number, bettorName: string) => Promise<boolean>;
  createTestGame: (questionMode?: QuestionMode, classicSubMode?: ClassicSubMode) => void;
  testAutoVote: () => void;
}

const GameContext = createContext<GameContextType | undefined>(undefined);

// ── Helpers ─────────────────────────────────────────────────

async function bindPlayerSession(gameId: string, wallet: string) {
  const existing = readPlayerSession(gameId);
  const token = existing ?? newPlayerSessionToken();
  savePlayerSession(gameId, token);
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await issuePlayerSession(gameId, wallet, token, existing);
      return;
    } catch (err) {
      lastError = err;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('could not bind player session');
}

const generateRoomCode = (): string => {
  const part1 = Math.floor(100 + Math.random() * 900);
  const part2 = Math.floor(100 + Math.random() * 900);
  return `${part1}-${part2}`;
};

const LAMPORTS_PER_SOL = 1_000_000_000;

function playerRowsToPlayers(rows: PlayerRow[], hostWallet: string): Player[] {
  const taken: string[] = [];
  return rows.map((r) => {
    const raw = r.display_name;
    const name = isGenericPlayerName(raw) ? assignTableAlias(r.wallet_address, taken) : raw;
    taken.push(name);
    return {
      id: r.wallet_address,
      name,
      balance: 0,
      isHost: r.wallet_address === hostWallet,
      walletAddress: r.wallet_address,
      isReady: r.is_ready ?? false,
      joinedRound: r.joined_round ?? 0,
    };
  });
}

function derivePotAmount(
  players: Player[],
  buyInAmount: number,
  currentPot?: number | null,
  previousPot = 0,
): number {
  if (typeof currentPot === 'number' && Number.isFinite(currentPot)) {
    return currentPot;
  }

  const readyPot = players.filter((player) => player.isReady).length * buyInAmount;
  return Math.max(readyPot, previousPot);
}

// ── Provider ────────────────────────────────────────────────

const STORAGE_KEY = 'transparent_game_state';

export const GameProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { getAccessToken } = usePrivyWallet();
  const accessToken = getAccessToken;
  setGameActionTokenReader(accessToken);
  const [gameState, setGameState] = useState<GameState | null>(() => {
    // Restore from localStorage on mount
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [predictions, setPredictions] = useState<PredictionRow[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<string[]>([]);

  const walletRef = useRef<WalletAdapter | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const gameIdRef = useRef<string | null>(null);
  const roomGenRef = useRef(0);
  const gameStateRef = useRef<GameState | null>(null);

  const commitRoom = useCallback((gameId: string | null) => {
    if (gameIdRef.current !== gameId) {
      roomGenRef.current += 1;
      setRefreshError(null);
    }
    gameIdRef.current = gameId;
  }, []);

  const setWalletAdapter = useCallback((adapter: WalletAdapter | null) => {
    walletRef.current = adapter;
    setGameAuthSigner(adapter);
    setGameActionWallet(adapter?.publicKey?.toBase58() ?? null);
  }, []);

  // Keep ref in sync
  useEffect(() => { gameStateRef.current = gameState; }, [gameState]);

  // ── Persist gameState to localStorage ──────────────────
  useEffect(() => {
    if (gameState) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(gameState));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  }, [gameState]);

  // ── Subscribe to real-time updates ─────────────────────

  const setupSubscription = useCallback(
    (gameId: string, hostWallet: string) => {
      // Unsubscribe from any previous game
      if (channelRef.current) {
        unsubscribeFromGame(channelRef.current);
      }

      if (gameIdRef.current !== gameId) {
        roomGenRef.current += 1;
        setRefreshError(null);
      }
      gameIdRef.current = gameId;

      const channel = subscribeToGame(
        gameId,
        // onGameChange
        (game: GameRow) => {
          if (gameIdRef.current !== gameId) return;
          setGameState((prev) => {
            if (!prev || prev.gameId !== gameId) return prev;
            const patch = sharedFieldsFromRow(game, prev);
            const currentQuestion = patch.currentQuestion ?? prev.currentQuestion;

            return {
              ...prev,
              ...patch,
              currentQuestion,
              currentPot: derivePotAmount(prev.players, prev.buyInAmount, game.current_pot, prev.currentPot),
            };
          });
        },
        // onPlayersChange
        (players: PlayerRow[]) => {
          if (gameIdRef.current !== gameId) return;
          setGameState((prev) => {
            if (!prev || prev.gameId !== gameId) return prev;
            const mapped = playerRowsToPlayers(players, hostWallet);
            return {
              ...prev,
              players: mapped,
              currentPot: derivePotAmount(mapped, prev.buyInAmount, undefined, prev.currentPot),
              totalVotes: mapped.length,
            };
          });
        },
        // onVotesChange — runs on ALL clients, calculates scores when all votes in
        (votes: VoteRow[]) => {
          if (gameIdRef.current !== gameId) return;
          setGameState((prev) => {
            if (!prev || prev.gameId !== gameId) return prev;
            const voteMap: Record<string, 'transparent' | 'fake'> = {};
            votes.forEach((v) => { voteMap[v.voter_wallet] = v.vote; });

            // Guard: only apply scores if votes belong to the CURRENT round
            // Prevents stale realtime events from corrupting state after round advances
            const voteRound = votes[0]?.round ?? -1;
            const isCurrentRound = voteRound === (prev.currentRound ?? 0);

            const hotSeatWallet = prev.currentPlayerInHotSeat;
            const eligibleVoters = eligibleVoterCount(prev.players, prev.currentRound ?? 0, hotSeatWallet);
            const votesNeeded = Math.max(eligibleVoters, 1);
            let newScores = prev.scores ?? {};

            const phase = prev.gamePhase ?? '';
            if (isCurrentRound && votes.length >= votesNeeded && hotSeatWallet && phase === 'voting-honesty') {
              const round = prev.currentRound ?? 0;
              if (!alreadyScoredRound(prev.scoredRounds, round)) {
                newScores = applyClassicHonestyScore(
                  newScores,
                  hotSeatWallet,
                  votes,
                  roundMultiplier(round, resolvedRoundCount(prev.numQuestions, prev.players.length)),
                );
                return {
                  ...prev,
                  votes: voteMap,
                  voteCount: votes.length,
                  scores: newScores,
                  scoredRounds: markRoundScored(prev.scoredRounds, round),
                };
              }
            }

            // If votes are stale (old round), just update the voteMap without overwriting
            if (!isCurrentRound) return { ...prev };

            return { ...prev, votes: voteMap, voteCount: votes.length, scores: newScores };
          });
        },
        // onQuestionsChange (hot-take mode)
        (questions: QuestionSubmissionRow[]) => {
          if (gameIdRef.current !== gameId) return;
          setGameState((prev) => {
            if (!prev || prev.gameId !== gameId) return prev;
            const round = prev.currentRound ?? 0;
            const mapped = mapQuestions(questions.filter((q) => q.round === round && (!prev.matchId || q.match_id === prev.matchId)));
            return {
              ...prev,
              submittedQuestions: mapped,
            };
          });
        },
        // onPredictionsChange — live update prediction bets
        (newPredictions: PredictionRow[]) => {
          setPredictions(newPredictions);
        },
        (requests) => {
          setGameState((prev) => prev && prev.gameId === gameId ? { ...prev, joinRequests: requests } : prev);
        },
      );

      // Listen for payout distribution (players receive this)
      channel.on('broadcast', { event: 'payout_distributed' }, (payload: { payload?: { payouts?: Record<string, number>; wallet?: string } }) => {
        const myWallet = walletRef.current?.publicKey?.toBase58();
        if (myWallet && payload?.payload?.payouts) {
          const myPayout = payload.payload.payouts[myWallet];
          if (myPayout && myPayout > 0) {
            setGameState(prev => prev ? {
              ...prev,
              myPayout: myPayout,
              potDistributed: true,
            } : null);
          }
        }
      });

      // Listen for leave requests via broadcast (host receives these)
      channel.on('broadcast', { event: 'leave_request' }, (payload: Record<string, unknown>) => {
        const inner = payload?.payload as Record<string, unknown> | undefined;
        const wallet = inner?.wallet as string | undefined;
        if (wallet) {
          setLeaveRequests(prev => prev.includes(wallet) ? prev : [...prev, wallet]);
        }
      });

      // Listen for host leaving (all players receive this)
      channel.on('broadcast', { event: 'host_leaving' }, () => {
        setGameState(prev => prev ? { ...prev, gameStatus: 'cancelled' } : null);
      });

      // Listen for leave approvals (player receives this)
      channel.on('broadcast', { event: 'leave_approved' }, (payload: { payload?: { payouts?: Record<string, number>; wallet?: string } }) => {
        const approvedWallet = payload?.payload?.wallet;
        const myWallet = walletRef.current?.publicKey?.toBase58();
        if (approvedWallet && approvedWallet === myWallet) {
          // Clean up local state (player will navigate away from WaitingRoomPage)
          if (channelRef.current) {
            unsubscribeFromGame(channelRef.current);
            channelRef.current = null;
          }
          commitRoom(null);
          setGameState(null);
          setError(null);
          setLoading(false);
        }
      });

      channelRef.current = channel;
    },
    [],
  );

  // ── Re-subscribe after page refresh ───────────────────
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && !channelRef.current) {
      try {
        const gs = JSON.parse(saved) as GameState;
        if (gs.gameId && gs.gameStatus !== 'gameover') {
          setupSubscription(gs.gameId, gs.hostWallet ?? '');
        }
      } catch { /* ignore */ }
    }
  }, [setupSubscription]);

  // ── Create Game ────────────────────────────────────────

  const createGame = useCallback(
    async (buyIn: number, roomName: string, questionMode: QuestionMode = 'classic', customQuestions?: string[], playerName?: string, payoutMode: PayoutMode = 'winner-takes-all', numQuestions: number = 0, classicSubMode?: ClassicSubMode, spice: SpiceSetting = 'mild', hostPlays: boolean = true) => {
      const wallet = walletRef.current;
      if (!wallet) {
        setError('Please connect your wallet first');
        return false;
      }

      const safeBuyIn = solStakesAllowed() ? buyIn : 0;
      const roomSpice: SpiceSetting = spice === 'spicy' ? 'spicy' : 'mild';

      setLoading(true);
      setError(null);

      try {
        const roomCode = generateRoomCode();
        const buyInLamports = Math.round(safeBuyIn * LAMPORTS_PER_SOL);

        // 1. Create on-chain
        let gamePdaStr: string | null = null;
        try {
          if (USE_ESCROW) {
            // Trustless: initialize the game + escrow PDA so buy-ins can be held on-chain
            const { gamePDA } = await createGameEscrow(wallet, roomCode, buyInLamports);
            gamePdaStr = gamePDA.toBase58();
          } else {
            await createGameOnChain(wallet, roomName || 'Game Room', buyInLamports);
          }
        } catch (chainErr) {
          console.warn('On-chain creation failed (may already exist or devnet issue):', chainErr);
          // Continue with Supabase — on-chain is optional during dev
        }

        // 2. Create in Supabase
        const game = await createGameInDB({
          room_code: roomCode,
          room_name: roomName || 'Game Room',
          host_wallet: wallet.publicKey.toBase58(),
          buy_in_lamports: buyInLamports,
          question_mode: questionMode,
          custom_questions: questionMode === 'free-for-all' ? (customQuestions ?? null) : null,
          payout_mode: payoutMode,
          num_questions: numQuestions > 0 ? numQuestions : null,
          game_pda: gamePdaStr,
          spice: roomSpice,
          classic_sub_mode: questionMode === 'classic' ? (classicSubMode ?? 'all-or-nothing') : null,
          host_plays: hostPlays,
          rounds_mode: numQuestions === -2 ? 'auto2' : numQuestions > 0 ? 'fixed' : 'auto',
        });

        const hostWallet = wallet.publicKey.toBase58();
        if (hostPlays) {
          await addPlayerToDB({
            game_id: game.id,
            wallet_address: hostWallet,
            display_name: playerName?.trim() || 'host',
            has_paid: true,
          });
        }
        await bindPlayerSession(game.id, hostWallet);

        const players = await getPlayersForGame(game.id);

        // 5. Determine first question
        const firstQuestion =
          questionMode === 'exposer'
            ? '' // Will be set during exposer flow
            : questionText(null);

        // 6. Set state. Bump the room generation first so an in-flight refresh
        // of the previous room cannot overwrite this one.
        try { sessionStorage.setItem('transparent_active_room', game.room_code.replace(/[^0-9]/g, '')); } catch { /* ignore */ }
        commitRoom(game.id);
        setGameState({
          roomCode: game.room_code,
          roomName: roomName || 'Game Room',
          buyInAmount: safeBuyIn,
          spice: roomSpice,
          players: playerRowsToPlayers(players, wallet.publicKey.toBase58()),
          currentPot: 0,
          gameStatus: 'waiting',
          currentQuestion: firstQuestion,
          currentPlayerInHotSeat: null,
          votes: {},
          voteCount: 0,
          totalVotes: 0,
          winner: null,
          gameId: game.id,
          hostWallet: wallet.publicKey.toBase58(),
          questionMode,
          payoutMode,
          numQuestions,
          hostPlays,
          playerCredits: hostPlays ? { [wallet.publicKey.toBase58()]: STARTER_PLAY_CREDITS } : {},
          submittedQuestions: [],
          questionVotes: {},
          gamePhase: undefined,
          currentRound: 0,
          scores: {},
          classicSubMode: questionMode === 'classic' ? (classicSubMode ?? 'all-or-nothing') : undefined,
          stakeVotes: {},
          questionBids: {},
        });

        // 7. Subscribe to real-time updates
        setupSubscription(game.id, wallet.publicKey.toBase58());
        return true;
      } catch (err) {
        console.error('Create game error:', err);
        setError(errorMessage(err, 'Failed to create game'));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [setupSubscription, commitRoom],
  );

  // ── Join Game ──────────────────────────────────────────

  const joinGame = useCallback(
    async (roomCode: string, playerName?: string) => {
      const wallet = walletRef.current;
      if (!wallet) {
        setError('Please connect your wallet first');
        return false;
      }

      setLoading(true);
      setError(null);

      try {
        // 1. Look up game by room code
        const game = await getGameByRoomCode(roomCode);
        if (!game) {
          setError('Game not found');
          setLoading(false);
          return false;
        }

        if (game.status === 'cancelled' || game.status === 'gameover') {
          setError(game.status === 'gameover' ? 'This game already finished' : 'This room was cancelled');
          setLoading(false);
          return false;
        }

        // 2. Add or resume the player. Mid-game refresh and late drop-in both land here.
        const walletAddr = wallet.publicKey.toBase58();
        const existingPlayers = await getPlayersForGame(game.id);
        const alreadySeated = existingPlayers.some((p) => p.wallet_address === walletAddr);
        if (!alreadySeated) {
          if (game.status !== 'waiting' && game.status !== 'playing' && game.status !== 'voting') {
            setError('Game already started');
            setLoading(false);
            return false;
          }
          const customName = playerName?.trim() ?? '';
          const joinerDisplayName = customName && !isGenericPlayerName(customName)
            ? customName
            : assignTableAlias(walletAddr, existingPlayers.map((p) => p.display_name));
          await addPlayerToDB({
            game_id: game.id,
            wallet_address: walletAddr,
            display_name: joinerDisplayName,
            has_paid: true,
            joined_round: lateJoinRound(game.status, game.current_round ?? 0),
          });
        }
        await bindPlayerSession(game.id, walletAddr);

        // 4. Fetch players
        const players = await getPlayersForGame(game.id);
        const buyIn = game.buy_in_lamports / LAMPORTS_PER_SOL;
        if (buyIn > 0 && !solStakesAllowed()) {
          setError('This room has a SOL buy-in. SOL stakes are off — join a free-play room.');
          setLoading(false);
          return false;
        }

        // 5. Determine question mode from DB
        const qMode = (game.question_mode as QuestionMode) || 'classic';
        const currentQuestion =
          qMode === 'exposer'
            ? ''
            : questionText(game.current_question_index);

        // 6. Set state. Commit the room id before publishing it so a refresh
        // started against the previous room cannot land on top.
        try { sessionStorage.setItem('transparent_active_room', game.room_code.replace(/[^0-9]/g, '')); } catch { /* ignore */ }
        commitRoom(game.id);
        setGameState({
          roomCode: game.room_code,
          roomName: game.room_name,
          buyInAmount: buyIn,
          spice: game.spice === 'spicy' ? 'spicy' : 'mild',
          players: playerRowsToPlayers(players, game.host_wallet),
          currentPot: players.length * buyIn,
          gameStatus: game.status,
          currentQuestion: game.current_question_text || currentQuestion,
          currentPlayerInHotSeat: game.current_hot_seat_player,
          votes: {},
          voteCount: 0,
          totalVotes: players.length,
          winner: null,
          gameId: game.id,
          hostWallet: game.host_wallet,
          questionMode: qMode,
          payoutMode: (game.payout_mode as PayoutMode) || 'winner-takes-all',
          numQuestions: game.num_questions ?? 0,
          submittedQuestions: [],
          questionVotes: {},
          gamePhase: (game.game_phase as GamePhase) || undefined,
          currentRound: game.current_round ?? 0,
          scores: (game.scores as GameState['scores']) ?? {},
          classicSubMode: (game.classic_sub_mode as ClassicSubMode) ?? undefined,
          currentRoundMode: (game.current_round_mode as GameState['currentRoundMode']) ?? undefined,
          storytellerPrompt: game.storyteller_prompt ?? undefined,
          phaseDeadlineAt: game.phase_deadline_at ?? null,
          usedQuestionIndices: game.used_question_indices ?? [],
          hotSeatHistory: game.hot_seat_history ?? {},
          hostPlays: game.host_plays ?? true,
          ffaBag: (game.ffa_bag as GameState['ffaBag']) ?? [],
          usedStorytellerPrompts: game.used_storyteller_prompts ?? [],
          digDeeper: (game.dig_deeper as GameState['digDeeper']) ?? {},
          winningQuestionAuthor: game.winning_question_author ?? null,
          lastRoundDeltas: game.last_round_deltas ?? {},
          playerCredits: game.player_credits ?? { [walletAddr]: STARTER_PLAY_CREDITS },
          cardUid: game.card_uid ?? null,
          potRaise: (game.pot_raise as GameState['potRaise']) ?? null,
          powerupState: (game.powerup_state as GameState['powerupState']) ?? null,
          joinRequests: game.join_requests ?? [],
          matchId: game.match_id ?? null,
          skipMode: game.skip_mode === 'chill' ? 'chill' : 'degen',
        });

        // 6. Subscribe
        setupSubscription(game.id, game.host_wallet);
        return true;
      } catch (err) {
        console.error('Join game error:', err);
        setError(errorMessage(err, 'Failed to join game'));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [setupSubscription, commitRoom],
  );

  const startRound = useCallback(async (
    gid: string | undefined,
    state: GameState,
    nextRound: number,
    nextPlayer: string | null,
    nextMode: 'classic' | 'exposer' | 'storyteller' | 'liar',
    history: Record<string, string>,
  ) => {
    const cleared = emptyRaise();
    if (gid) {
      try {
        await callGameAction({
          action: 'initialize_next_round',
          gameId: gid,
          sessionToken: readPlayerSession(gid),
          matchId: state.matchId,
          fromRound: Math.max(nextRound - 1, 0),
          nextHotSeat: nextPlayer,
          start: nextRound === 0,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'could not start the round');
        return;
      }
      return;
    }
    if (gid) await updateGameStatus(gid, { pot_raise: cleared as unknown as Record<string, unknown> });
    setGameState((prev) => prev ? { ...prev, potRaise: cleared } : null);
    if (nextMode === 'liar') {
      const prompt = pickLiarPrompt(state.spice, state.usedLiarPrompts ?? []);
      const usedPrompts = [...(state.usedLiarPrompts ?? []), prompt];
      const deadline = phaseDeadlineIso('liar-discuss');
      if (gid) {
        const ok = await startLiarRound({
          gameId: gid,
          round: nextRound,
          prompt,
          deadline,
          scores: state.scores ?? {},
          ffaBag: state.ffaBag ?? [],
          usedPrompts,
          history,
        });
        if (!ok) {
          setError('Could not start the liar round');
          return;
        }
      }
      setGameState(prev => prev ? {
        ...prev,
        currentRound: nextRound,
        currentQuestion: prompt,
        storytellerPrompt: prompt,
        gamePhase: 'liar-discuss',
        votes: {}, voteCount: 0,
        currentRoundMode: 'liar',
        hotSeatHistory: history,
        phaseDeadlineAt: deadline,
        digDeeper: { lifetime: prev?.digDeeper?.lifetime ?? 0 },
        usedLiarPrompts: usedPrompts,
        liarIsMe: null,
        liarWallet: null,
        liarVotes: {},
        lastRoundDeltas: {},
      } : null);
      return;
    }

    if (nextMode === 'storyteller') {
      const prompt = pickStorytellerPrompt(state.spice, state.usedStorytellerPrompts ?? []);
      const usedPrompts = [...(state.usedStorytellerPrompts ?? []), prompt];
      const deadline = phaseDeadlineIso('storyteller-prep');
      if (gid) {
        await updateGameStatus(gid, {
          current_round: nextRound,
          current_hot_seat_player: nextPlayer,
          game_phase: 'storyteller-prep',
          storyteller_choice: null,
          current_round_mode: 'storyteller',
          storyteller_prompt: prompt,
          current_question_text: prompt,
          hot_seat_history: history,
          phase_deadline_at: deadline,
          scores: state.scores ?? {},
          used_storyteller_prompts: usedPrompts,
          ffa_bag: state.ffaBag ?? [],
          dig_deeper: { lifetime: state.digDeeper?.lifetime ?? 0 },
          winning_question_author: null,
          last_round_deltas: {},
        });
      }
      setGameState(prev => prev ? {
        ...prev,
        currentRound: nextRound,
        currentPlayerInHotSeat: nextPlayer,
        currentQuestion: prompt,
        storytellerPrompt: prompt,
        storytellerChoice: null,
        gamePhase: 'storyteller-prep',
        votes: {}, voteCount: 0, stakeVotes: {},
        currentRoundMode: 'storyteller',
        hotSeatHistory: history,
        phaseDeadlineAt: deadline,
        submittedQuestions: [],
        questionVotes: {},
        usedStorytellerPrompts: usedPrompts,
        digDeeper: { lifetime: prev?.digDeeper?.lifetime ?? 0 },
        winningQuestionAuthor: null,
        lastRoundDeltas: {},
      } : null);
      return;
    }

    if (nextMode === 'exposer') {
      const deadline = phaseDeadlineIso('submitting-questions');
      if (gid) {
        await updateGameStatus(gid, {
          current_round: nextRound,
          current_hot_seat_player: nextPlayer,
          game_phase: 'submitting-questions',
          current_round_mode: 'exposer',
          current_question_text: '',
          storyteller_choice: null,
          hot_seat_history: history,
          phase_deadline_at: deadline,
          scores: state.scores ?? {},
          ffa_bag: state.ffaBag ?? [],
          dig_deeper: { lifetime: state.digDeeper?.lifetime ?? 0 },
          winning_question_author: null,
        });
      }
      setGameState(prev => prev ? {
        ...prev,
        currentRound: nextRound,
        currentPlayerInHotSeat: nextPlayer,
        currentQuestion: '',
        gamePhase: 'submitting-questions',
        digDeeper: { lifetime: prev?.digDeeper?.lifetime ?? 0 },
        winningQuestionAuthor: null,
        votes: {}, voteCount: 0,
        submittedQuestions: [],
        questionVotes: {},
        questionBids: {},
        currentRoundMode: 'exposer',
        hotSeatHistory: history,
        phaseDeadlineAt: deadline,
        storytellerChoice: null,
      } : null);
      return;
    }

    const usedIdxs = state.usedQuestionIndices || [];
    const totalRounds = resolvedRoundCount(state.numQuestions, state.players.length);
    const nextQIdx = pickEscalatedQuestionIndex(state.spice, usedIdxs, nextRound, totalRounds);
    const text = questionText(nextQIdx);
    const used = [...usedIdxs, nextQIdx];
    if (gid) {
      await updateGameStatus(gid, {
        current_round: nextRound,
        current_hot_seat_player: nextPlayer,
        game_phase: 'answering',
        current_question_index: nextQIdx,
        current_round_mode: 'classic',
        current_question_text: text,
        used_question_indices: used,
        storyteller_choice: null,
        hot_seat_history: history,
        phase_deadline_at: null,
        scores: state.scores ?? {},
        ffa_bag: state.ffaBag ?? [],
        dig_deeper: { lifetime: state.digDeeper?.lifetime ?? 0 },
        winning_question_author: null,
      });
    }
    setGameState(prev => prev ? {
      ...prev,
      currentRound: nextRound,
      currentPlayerInHotSeat: nextPlayer,
      currentQuestion: text,
      gamePhase: 'answering',
      digDeeper: { lifetime: prev?.digDeeper?.lifetime ?? 0 },
      winningQuestionAuthor: null,
      votes: {}, voteCount: 0,
      usedQuestionIndices: used,
      currentRoundMode: 'classic',
      hotSeatHistory: history,
      phaseDeadlineAt: null,
      storytellerChoice: null,
    } : null);
  }, []);

  // ── Start Game (Host only) ─────────────────────────────

  const startGame = useCallback(async () => {
    if (!gameState) return false;

    if (gameState.players.length < 2) {
      setError('Need at least 2 players to start');
      return false;
    }

    const gid = gameState.gameId;
    if (!gid) {
      setGameState((prev) => (prev ? { ...prev, gameStatus: 'playing', currentPlayerInHotSeat: prev.players[0]?.id ?? null } : null));
      return true;
    }

    roomGenRef.current += 1;
    setLoading(true);
    try {
      const seatedRows = gid ? await getPlayersForGame(gid) : [];
      const seated = seatedRows.length ? playerRowsToPlayers(seatedRows, gameState.hostWallet ?? '') : gameState.players;
      const firstPlayer = seated[0]?.id ?? gameState.players[0]?.id ?? null;
      const questionMode = gameState.questionMode;

      const history = historyWith({}, 0, firstPlayer);
      const totalRounds = resolvedRoundCount(gameState.numQuestions, seated.length);
      const dealt = questionMode === 'free-for-all' ? dealFromBag([]) : { mode: activeRoundMode(questionMode), bag: [] as Array<'classic' | 'exposer' | 'storyteller' | 'liar'> };
      const startMode = dealt.mode;
      const credits: Record<string, number> = {};
      for (const p of seated) credits[p.id] = STARTER_PLAY_CREDITS;
      const hands: Record<string, PowerupCard[]> = {};
      for (const p of seated) {
        const { data, error } = await supabase.from('powerup_cards').select('*').eq('owner_wallet', p.id).eq('game_key', false);
        if (error) throw new Error('could not load card inventory');
        const owned = ((data ?? []) as Array<Record<string, unknown>>).filter((row) => row.mint_address && (row.chain_status === 'minted' || row.chain_status === 'transferred'));
        hands[p.id] = owned.map((row) => ({
          id: String(row.id),
          serial: String(row.serial),
          kind: row.kind as PowerupCard['kind'],
          ownerWallet: String(row.owner_wallet),
          edition: String(row.edition ?? 'first'),
          gamesPlayed: Number(row.games_played ?? 0),
          tablesPlayed: Number(row.tables_played ?? 0),
          uses: Number(row.uses ?? 0),
          mintAddress: (row.mint_address as string | null) ?? null,
          chainStatus: String(row.chain_status ?? 'pending'),
        }));
      }
      const powerupState = { hands, plays: [] as PowerupPlay[], circulated: false, roster: seated.map((p) => p.id), archive: {}, draws: [] };
      const potRaise = emptyRaise();
      let matchId: string | undefined;
      if (gid) {
        const started = await callGameAction<{ matchId?: string }>({
          action: 'start_table',
          gameId: gid,
          sessionToken: readPlayerSession(gid),
          hotSeat: firstPlayer,
          rounds: totalRounds,
        });
        matchId = started.matchId;
        if (!matchId) throw new Error('could not start the match');
      }

      if (startMode === 'liar') {
        const prompt = pickLiarPrompt(gameState.spice, []);
        const deadline = phaseDeadlineIso('liar-discuss');
        const ok = await startLiarRound({
          gameId: gid,
          round: 0,
          prompt,
          deadline,
          ffaBag: dealt.bag,
          usedPrompts: [prompt],
          history,
          numQuestions: totalRounds,
          credits,
          status: 'playing',
        });
        if (!ok) throw new Error('Could not start the liar round');
        setGameState((prev) => prev ? {
          ...prev,
          gameStatus: 'playing',
          currentQuestion: prompt,
          gamePhase: 'liar-discuss',
          currentRound: 0,
          currentRoundMode: 'liar',
          hotSeatHistory: history,
          phaseDeadlineAt: deadline,
          numQuestions: totalRounds,
          ffaBag: dealt.bag,
          usedLiarPrompts: [prompt],
          playerCredits: credits,
          liarIsMe: null,
          liarWallet: null,
          liarVotes: {},
        } : null);
      } else if (startMode === 'storyteller') {
        const prompt = pickStorytellerPrompt(gameState.spice, []);
        const deadline = phaseDeadlineIso('storyteller-prep');
        await updateGameStatus(gid, {
          status: 'playing',
          current_hot_seat_player: firstPlayer,
          current_question_index: 0,
          game_phase: 'storyteller-prep',
          current_round: 0,
          current_round_mode: 'storyteller',
          storyteller_prompt: prompt,
          current_question_text: prompt,
          storyteller_choice: null,
          hot_seat_history: history,
          phase_deadline_at: deadline,
          num_questions: totalRounds,
          ffa_bag: dealt.bag,
          used_storyteller_prompts: [prompt],
          player_credits: credits,
        });

        setGameState((prev) =>
          prev
            ? {
                ...prev,
                gameStatus: 'playing',
                currentPlayerInHotSeat: firstPlayer,
                currentQuestion: prompt,
                gamePhase: 'storyteller-prep',
                currentRound: 0,
                storytellerChoice: null,
                storytellerPrompt: prompt,
                currentRoundMode: 'storyteller',
                hotSeatHistory: history,
                phaseDeadlineAt: deadline,
                numQuestions: totalRounds,
                ffaBag: dealt.bag,
                usedStorytellerPrompts: [prompt],
                playerCredits: credits,
              }
            : null,
        );
      } else if (startMode === 'exposer') {
        const deadline = phaseDeadlineIso('submitting-questions');
        await updateGameStatus(gid, {
          status: 'playing',
          current_hot_seat_player: firstPlayer,
          current_question_index: 0,
          game_phase: 'submitting-questions',
          current_round: 0,
          current_round_mode: 'exposer',
          current_question_text: '',
          hot_seat_history: history,
          phase_deadline_at: deadline,
          num_questions: totalRounds,
          ffa_bag: dealt.bag,
          player_credits: credits,
        });

        setGameState((prev) =>
          prev
            ? {
                ...prev,
                gameStatus: 'playing',
                currentPlayerInHotSeat: firstPlayer,
                currentQuestion: '',
                gamePhase: 'submitting-questions',
                currentRound: 0,
                submittedQuestions: [],
                questionVotes: {},
                questionBids: {},
                currentRoundMode: 'exposer',
                hotSeatHistory: history,
                phaseDeadlineAt: deadline,
                numQuestions: totalRounds,
                ffaBag: dealt.bag,
                playerCredits: credits,
              }
            : null,
        );
      } else {
        const qIdx = pickEscalatedQuestionIndex(gameState?.spice, [], 0, totalRounds);
        const text = questionText(qIdx);
        await updateGameStatus(gid, {
          status: 'playing',
          current_hot_seat_player: firstPlayer,
          current_question_index: qIdx,
          game_phase: 'answering',
          current_round: 0,
          current_round_mode: 'classic',
          current_question_text: text,
          used_question_indices: [qIdx],
          classic_sub_mode: gameState.classicSubMode ?? 'all-or-nothing',
          hot_seat_history: history,
          phase_deadline_at: null,
          num_questions: totalRounds,
          ffa_bag: dealt.bag,
          player_credits: credits,
        });

        setGameState((prev) =>
          prev
            ? {
                ...prev,
                gameStatus: 'playing',
                currentPlayerInHotSeat: firstPlayer,
                currentQuestion: text,
                gamePhase: 'answering',
                currentRound: 0,
                usedQuestionIndices: [qIdx],
                currentRoundMode: 'classic',
                hotSeatHistory: history,
                phaseDeadlineAt: null,
                numQuestions: totalRounds,
                ffaBag: dealt.bag,
                playerCredits: credits,
              }
            : null,
        );
      }
      if (gid && matchId) {
        if (startMode !== 'liar') {
          await callGameAction({
            action: 'initialize_next_round',
            gameId: gid,
            sessionToken: readPlayerSession(gid),
            matchId,
            fromRound: 0,
            nextHotSeat: firstPlayer,
            start: true,
          });
        }
        const opened = await callGameAction<{ player_credits?: Record<string, number>; powerup_state?: GameState['powerupState'] }>({
          action: 'open_match_economy',
          gameId: gid,
          sessionToken: readPlayerSession(gid),
        });
        setGameState((prev) => prev ? {
          ...prev,
          matchId: String(matchId),
          playerCredits: opened.player_credits ?? credits,
          powerupState: opened.powerup_state ?? powerupState,
        } : null);
      }
      setGameState((prev) => prev ? { ...prev, playerCredits: credits, powerupState, potRaise } : null);
    } catch (err) {
      console.error('Start game error:', err);
      setError(errorMessage(err, 'Failed to start game'));
      return false;
    } finally {
      setLoading(false);
    }
    return true;
  }, [gameState]);

  // ── Cast Vote ──────────────────────────────────────────

  const castVote = useCallback(
    async (vote: 'transparent' | 'fake') => {
      if (!gameState) return;
      const wallet = walletRef.current;
      const isTestMode = gameState.roomCode === '000-000';
      const myWalletId = isTestMode ? 'test-host' : wallet?.publicKey?.toBase58();
      if (!myWalletId) return;

      const gid = gameState.gameId;
      if (!gid) {
        // Fallback for offline/test mode
        setGameState((prev) => {
          if (!prev) return null;
          const newVotes = { ...prev.votes, [myWalletId]: vote };
          const count = Object.keys(newVotes).length;
          return { ...prev, votes: newVotes, voteCount: count };
        });
        return;
      }

      try {
        // Use currentRound for accurate round tracking across all question modes
        const round = gameState.currentRound ?? 0;

        const { data: live } = await supabase.from('games').select('match_id').eq('id', gid).maybeSingle();
        await insertVote({
          game_id: gid,
          match_id: live?.match_id ?? gameState.matchId ?? null,
          round,
          voter_wallet: myWalletId,
          vote,
        });

        // Update locally for immediate feedback
        setGameState((prev) => {
          if (!prev) return null;
          const newVotes = { ...prev.votes, [myWalletId]: vote };
          return { ...prev, votes: newVotes, voteCount: Object.keys(newVotes).length };
        });

        // Round advance is owned by the host (or a vote-complete player via
        // advance-phase). Recording the vote is enough; polling/realtime sync
        // the rest so exposer/storyteller rounds do not jump into Classic.
      } catch (err) {
        console.error('Vote error:', err);
        setError(errorMessage(err, 'Failed to cast vote'));
      }
    },
    [gameState],
  );

  // ── Submit Question (Hot-Take Mode) ─────────────────────

  const submitQuestion = useCallback(
    async (text: string) => {
      if (!gameState) return;
      const wallet = walletRef.current;
      const isTestMode = gameState.roomCode === '000-000';
      const myWalletId = isTestMode ? 'test-host' : wallet?.publicKey?.toBase58();
      if (!myWalletId) return;
      if (!canSubmitExposerQuestion({
        wallet: myWalletId,
        hostWallet: gameState.hostWallet ?? '',
        hostPlays: gameState.hostPlays,
        hotSeatId: gameState.currentPlayerInHotSeat,
        playerIds: gameState.players.map((p) => p.id),
      })) {
        setError('Only players who are not in the hot seat can write a question');
        return;
      }

      const gid = gameState.gameId;

      if (!gid) {
        // Local-only fallback for test mode
        setGameState(prev => {
          if (!prev) return null;
          const newQ: SubmittedQuestion = { id: `test-q-${Date.now()}`, text, submitterId: myWalletId, votes: 0 };
          return { ...prev, submittedQuestions: [...(prev.submittedQuestions ?? []), newQ] };
        });
        return;
      }

      try {
        const round = gameState.currentRound ?? 0;
        await submitQuestionToDB({
          game_id: gid,
          match_id: gameState.matchId,
          round,
          submitter_wallet: myWalletId,
          question_text: text,
        });
      } catch (err) {
        console.error('Submit question error:', err);
        setError(errorMessage(err, 'Failed to submit question'));
      }
    },
    [gameState],
  );

  // ── Vote for Question (Hot-Take Mode) ──────────────────

  const voteForQuestion = useCallback(
    async (questionId: string) => {
      if (!gameState) return false;
      const wallet = walletRef.current;
      const isTestMode = gameState.roomCode === '000-000';
      const myWalletId = isTestMode ? 'test-host' : wallet?.publicKey?.toBase58();
      if (!myWalletId) return false;
      if (myWalletId === gameState.currentPlayerInHotSeat) return false;

      const gid = gameState.gameId;

      if (gid) {
        try {
          await voteForQuestionInDB(questionId, {
            gameId: gid,
            round: gameState.currentRound ?? 0,
            voter: myWalletId,
          });
        } catch (err) {
          console.error('Vote for question error:', err);
          setError(errorMessage(err, 'Failed to vote for question'));
          return false;
        }
      }

      setGameState((prev) => {
        if (!prev) return null;
        // Also increment the question's vote count locally
        const updatedQuestions = (prev.submittedQuestions ?? []).map(q =>
          q.id === questionId ? { ...q, votes: q.votes + 1 } : q
        );
        return {
          ...prev,
          submittedQuestions: updatedQuestions,
          questionVotes: {
            ...(prev.questionVotes ?? {}),
            [myWalletId]: questionId,
          },
        };
      });
      return true;
    },
    [gameState],
  );

  // ── Advance Hot-Take Phase ─────────────────────────────

  const advanceHotTakePhase = useCallback(async () => {
    if (!gameState) return;
    const gid = gameState.gameId;

    const currentPhase = gameState.gamePhase;

    try {
      if (currentPhase === 'submitting-questions') {
        const deadline = phaseDeadlineIso('voting-question');
        if (gid) await updateGameStatus(gid, { game_phase: 'voting-question', phase_deadline_at: deadline });
        setGameState((prev) =>
          prev ? { ...prev, gamePhase: 'voting-question', phaseDeadlineAt: deadline } : null,
        );
      } else if (currentPhase === 'voting-question') {
        const questions = gameState.submittedQuestions ?? [];
        const winner = questions.reduce(
          (best, q) => (q.votes > best.votes ? q : best),
          questions[0],
        );
        const winningText = winner?.text || 'No question submitted';
        const author = winner?.submitterId ?? null;
        const multiplier = roundMultiplier(gameState.currentRound ?? 0, resolvedRoundCount(gameState.numQuestions, gameState.players.length));
        const scores = applyExposerWriterBonus(gameState.scores ?? {}, author, multiplier);
        const credits = author ? addCredits(gameState.playerCredits, author, EXPOSER_WRITER_CREDITS) : (gameState.playerCredits ?? {});

        if (gid) await updateGameStatus(gid, {
          game_phase: 'answering',
          current_question_text: winningText,
          phase_deadline_at: null,
          winning_question_author: author,
          scores,
          player_credits: credits,
        });
        setGameState((prev) =>
          prev
            ? { ...prev, gamePhase: 'answering', currentQuestion: winningText, phaseDeadlineAt: null, winningQuestionAuthor: author, scores, playerCredits: credits }
            : null,
        );
      } else if (currentPhase === 'answering') {
        const deadline = phaseDeadlineIso('cross-exam');
        if (gid) await updateGameStatus(gid, { game_phase: 'cross-exam', phase_deadline_at: deadline, dig_deeper: { lifetime: gameState.digDeeper?.lifetime ?? 0 } });
        setGameState((prev) =>
          prev ? { ...prev, gamePhase: 'cross-exam', phaseDeadlineAt: deadline, digDeeper: { lifetime: prev.digDeeper?.lifetime ?? 0 } } : null,
        );
      } else if (currentPhase === 'cross-exam') {
        const deadline = phaseDeadlineIso('voting-honesty');
        if (gid) await updateGameStatus(gid, { game_phase: 'voting-honesty', phase_deadline_at: deadline });
        setGameState((prev) =>
          prev ? { ...prev, gamePhase: 'voting-honesty', phaseDeadlineAt: deadline } : null,
        );
      } else if (currentPhase === 'voting-honesty') {
        const nextPlayer = nextHotSeatId(gameState.players, gameState.currentPlayerInHotSeat);
        const nextRound = (gameState.currentRound ?? 0) + 1;
        const totalRounds = resolvedRoundCount(gameState.numQuestions, gameState.players.length);
        const history = historyWith(gameState.hotSeatHistory, nextRound, nextPlayer);
        const hotSeatWallet = gameState.currentPlayerInHotSeat;
        let scores = gameState.scores ?? {};
        const currentRound = gameState.currentRound ?? 0;
        let scoredRounds = gameState.scoredRounds ?? [];
        if (hotSeatWallet && !alreadyScoredRound(scoredRounds, currentRound)) {
          const votes = Object.values(gameState.votes ?? {}).map((vote) => ({ vote }));
          scores = applyClassicHonestyScore(scores, hotSeatWallet, votes, roundMultiplier(currentRound, totalRounds));
          scoredRounds = markRoundScored(scoredRounds, currentRound);
        }

        if (nextRound >= totalRounds) {
          if (gid) await updateGameStatus(gid, { status: 'gameover', scores, scored_rounds: scoredRounds });
          setGameState((prev) => (prev ? { ...prev, gameStatus: 'gameover', scores, scoredRounds } : null));
        } else {
          const dealt = gameState.questionMode === 'free-for-all'
            ? dealFromBag(gameState.ffaBag)
            : { mode: activeRoundMode(gameState.questionMode, gameState.currentRoundMode), bag: gameState.ffaBag ?? [] };
          if (gid) await updateGameStatus(gid, { scores, scored_rounds: scoredRounds });
          await startRound(gid, { ...gameState, scores, scoredRounds, ffaBag: dealt.bag }, nextRound, nextPlayer, dealt.mode, history);
        }
      }
    } catch (err) {
      console.error('Advance phase error:', err);
      setError(errorMessage(err, 'Failed to advance phase'));
    }
  }, [gameState]);

  // ── Select Winner ──────────────────────────────────────

  const selectWinner = useCallback((playerId: string) => {
    setGameState((prev) => (prev ? { ...prev, winner: playerId } : null));
  }, []);

  // ── Distribute Winnings ────────────────────────────────

  const distributeWinnings = useCallback(
    async (winnerWallet: string) => {
      const wallet = walletRef.current;
      if (!wallet || !gameState) return;

      setLoading(true);
      try {
        const gid = gameState.gameId;
        const hostWallet = gameState.hostWallet;
        const isHost = wallet.publicKey.toBase58() === hostWallet;

        // Only attempt on-chain distribution if there's an actual buy-in and we're the host
        if (gameState.buyInAmount > 0 && isHost) {
          try {
            const hostPubkey = new PublicKey(hostWallet);
            // Escrow PDAs are derived from host + room *code* (must match
            // create_game seeds); the legacy stub used roomName.
            const [gamePDA] = USE_ESCROW
              ? deriveEscrowGamePDA(hostPubkey, gameState.roomCode)
              : deriveGamePDA(hostPubkey, gameState.roomName);

            // Compute payouts (lamports per wallet) once, up front
            const payoutsLamports: Record<string, number> = {};
            let splitPayoutsSol: Record<string, number> | null = null;
            if (gameState.payoutMode === 'winner-takes-all') {
              payoutsLamports[winnerWallet] = Math.round(gameState.currentPot * LAMPORTS_PER_SOL);
            } else if (gameState.payoutMode === 'split-pot') {
              // Split pot by honesty scores. Host is pot holder only — exclude.
              const playerScores: Record<string, { transparent: number; fake: number; rounds: number }> = {};
              const allScores = gameState.scores ?? {};
              for (const [w, s] of Object.entries(allScores)) {
                if (w !== hostWallet) playerScores[w] = s;
              }
              const totalRounds = resolvedRoundCount(gameState.numQuestions, gameState.players.length);
              splitPayoutsSol = calculateSplitPayouts(playerScores, gameState.buyInAmount, totalRounds);
              for (const [w, amountSol] of Object.entries(splitPayoutsSol)) {
                if (amountSol > 0) payoutsLamports[w] = Math.round(amountSol * LAMPORTS_PER_SOL);
              }
            }

            // Hardened path: the settle-game Edge Function verifies the host's
            // wallet signature + game state, then triggers on-chain distribution
            // from the escrow PDA via the settlement authority.
            let settledViaEdge = false;
            if (USE_ESCROW && USE_EDGE_GAME_AUTH && gid) {
              try {
                await settleGameViaEdge({ gameId: gid, action: 'distribute', payouts: payoutsLamports });
                settledViaEdge = true;
              } catch (edgeErr) {
                console.warn('[settle] Edge settlement failed, falling back to host-signed distribute:', edgeErr);
              }
            }

            if (!settledViaEdge) {
              // Host-signed path: distribute directly (escrow program still
              // enforces host authority on-chain).
              for (const [playerWallet, lamports] of Object.entries(payoutsLamports)) {
                if (lamports <= 0) continue;
                try {
                  const playerPubkey = new PublicKey(playerWallet);
                  if (USE_ESCROW) {
                    await distributeEscrow(wallet, gamePDA, playerPubkey, lamports);
                  } else {
                    try {
                      await distributeViaMagicBlock(wallet, playerPubkey, lamports);
                    } catch (mbErr) {
                      console.warn('[MagicBlock] ER distribute failed, falling back:', mbErr);
                      await distributeOnChain(wallet, gamePDA, playerPubkey, lamports);
                    }
                  }
                } catch (sendErr) {
                  console.warn(`[distribute] Failed to send to ${playerWallet}:`, sendErr);
                }
              }
            }

            // Broadcast payout results to all clients
            if (channelRef.current) {
              channelRef.current.send({
                type: 'broadcast',
                event: 'payout_distributed',
                payload: gameState.payoutMode === 'split-pot'
                  ? { mode: 'split-pot', payouts: splitPayoutsSol ?? {} }
                  : { mode: 'winner-takes-all', payouts: { [winnerWallet]: gameState.currentPot } },
              });
            }
          } catch (chainErr) {
            console.warn('On-chain distribution failed (non-fatal):', chainErr);
          }
        }

        if (gid) await updateGameStatus(gid, { status: 'gameover' });

        setGameState((prev) =>
          prev ? { ...prev, gameStatus: 'gameover', winner: winnerWallet } : null,
        );

        // Record persistent player stats (non-fatal)
        try {
          const allScores = gameState.scores ?? {};
          const hostW = gameState.hostWallet ?? '';
          const isSplit = gameState.payoutMode === 'split-pot';
          const totalR = resolvedRoundCount(gameState.numQuestions, gameState.players.length);
          const playerScoresForCalc: Record<string, { transparent: number; fake: number; rounds: number }> = {};
          for (const [w, s] of Object.entries(allScores)) {
            if (w !== hostW) playerScoresForCalc[w] = s;
          }
          const payoutsMap = isSplit
            ? calculateSplitPayouts(playerScoresForCalc, gameState.buyInAmount, totalR)
            : { [winnerWallet]: gameState.currentPot };

          for (const player of gameState.players) {
            if (player.id === hostW) continue; // host isn't a player
            const score = allScores[player.id] ?? { transparent: 0, fake: 0, rounds: 0 };
            const payout = payoutsMap[player.id] ?? 0;
            const net = payout - gameState.buyInAmount;
            await upsertPlayerStats(player.id, player.name, {
              games: 1,
              solWon: Math.max(0, net),
              solLost: Math.max(0, -net),
              transparentVotes: score.transparent,
              fakeVotes: score.fake,
            });
          }
        } catch (statsErr) {
          console.warn('[stats] Failed to record game stats:', statsErr);
        }
      } catch (err) {
        console.error('Distribute error:', err);
        setError(errorMessage(err, 'Failed to distribute winnings'));
      } finally {
        setLoading(false);
      }
    },
    [gameState],
  );

  // ── Host Pick Question ─────────────────────────────────

  const hostPickQuestion = useCallback(async (question: string, index: number) => {
    if (!gameState) return;
    const gid = gameState.gameId;

    if (gid) {
      await callGameAction({
        action: 'host_pick_question',
        gameId: gid,
        sessionToken: readPlayerSession(gid),
        questionIndex: index >= 0 ? index : 0,
        questionText: question,
      });
    }

    setGameState((prev) =>
      prev
        ? {
            ...prev,
            currentQuestion: question,
            gamePhase: 'answering',
            usedQuestionIndices: index >= 0
              ? [...(prev.usedQuestionIndices || []), index]
              : prev.usedQuestionIndices || [],
          }
        : null,
    );
  }, [gameState]);

  // ── Send Questions to Player Vote ──────────────────────

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const sendQuestionsToVote = useCallback(async (questions: string[], _indices: number[]) => {
    if (!gameState) return;
    const gid = gameState.gameId;

    if (gid) {
      await updateGameStatus(gid, {
        game_phase: 'player-voting',
        question_options: questions,
      });
    }

    setGameState((prev) =>
      prev
        ? {
            ...prev,
            gamePhase: 'player-voting',
            questionOptions: questions,
            questionPickVotes: {},
          }
        : null,
    );
  }, [gameState]);

  // ── Vote for Question Option (player voting mode) ──────

  const voteForQuestionOption = useCallback(async (optionIndex: number) => {
    if (!gameState) return;
    const myWallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!myWallet) return;

    setGameState((prev) =>
      prev
        ? {
            ...prev,
            questionPickVotes: {
              ...(prev.questionPickVotes || {}),
              [myWallet]: optionIndex,
            },
          }
        : null,
    );

    // If using Supabase, persist the vote
    const gid = gameState.gameId;
    if (gid) {
      try {
        await updateGameStatus(gid, {
          question_pick_votes: {
            ...(gameState.questionPickVotes || {}),
            [myWallet]: optionIndex,
          },
        });
      } catch (e) {
        console.error('Failed to persist question vote:', e);
      }
    }
  }, [gameState]);

  // ── Raise the Pot ─────────────────────────────────────

  const raisePot = useCallback(async (amount: number) => {
    if (!gameState || amount <= 0) return;

    const newPot = (gameState.currentPot || 0) + amount;

    setGameState((prev) =>
      prev
        ? {
            ...prev,
            currentPot: newPot,
          }
        : null,
    );

    // If using Supabase, persist the pot increase
    const gid = gameState.gameId;
    if (gid) {
      try {
        await updateGameStatus(gid, {
          current_pot: newPot,
        });
      } catch (e) {
        console.error('Failed to raise pot:', e);
      }
    }
  }, [gameState]);

  // ── Force Advance Round (host skip) ───────────────────

  const forceAdvanceRound = useCallback(async () => {
    const state = gameStateRef.current;
    if (!state) return;
    const gid = state.gameId;
    const nextRound = (state.currentRound ?? 0) + 1;
    const totalRounds = resolvedRoundCount(state.numQuestions, state.players.length);
    if (nextRound >= totalRounds) {
      if (gid) await updateGameStatus(gid, { status: 'gameover', scores: state.scores ?? {} });
      setGameState(prev => prev ? { ...prev, gameStatus: 'gameover' } : null);
      return;
    }
    const nextPlayer = nextHotSeatId(state.players, state.currentPlayerInHotSeat);
    const history = historyWith(state.hotSeatHistory, nextRound, nextPlayer);
    const dealt = state.questionMode === 'free-for-all'
      ? dealFromBag(state.ffaBag)
      : { mode: activeRoundMode(state.questionMode, state.currentRoundMode), bag: state.ffaBag ?? [] };
    await startRound(gid, { ...state, ffaBag: dealt.bag }, nextRound, nextPlayer, dealt.mode, history);
  }, [startRound]);

  // ── End Game Now ───────────────────────────────────────

    // ── Storyteller Mode ──────────────────────────────────

  const storytellerChoose = useCallback(async (choice: 'truth' | 'fake') => {
    if (!gameState) return;
    const gid = gameState.gameId;

    const deadline = phaseDeadlineIso('storyteller-telling');
    setGameState(prev => prev ? { ...prev, storytellerChoice: choice, gamePhase: 'storyteller-telling', phaseDeadlineAt: deadline, digDeeper: { lifetime: prev.digDeeper?.lifetime ?? 0 } } : null);

    if (gid) {
      const wallet = walletRef.current?.publicKey?.toBase58() ?? gameState.currentPlayerInHotSeat ?? '';
      try {
        await putStorytellerSecret(gid, gameState.currentRound ?? 0, choice, wallet);
      } catch (err) {
        console.warn('[storyteller] secret persist failed:', err);
      }
      await updateGameStatus(gid, {
        game_phase: 'storyteller-telling',
        storyteller_choice: null,
        phase_deadline_at: deadline,
        dig_deeper: { lifetime: gameState.digDeeper?.lifetime ?? 0 },
        storyteller_prompt: gameState.storytellerPrompt ?? gameState.currentQuestion,
        current_question_text: gameState.storytellerPrompt ?? gameState.currentQuestion,
      });
    }
  }, [gameState]);

  const castLiarVote = useCallback(async (targetWallet: string) => {
    if (!gameState) return;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!canCastLiarVote(wallet, targetWallet)) return;
    if (gameState.gamePhase !== 'liar-vote') return;
    if (gameState.liarVotes?.[wallet]) return;
    const gid = gameState.gameId;
    let votes = { ...(gameState.liarVotes ?? {}), [wallet]: targetWallet };
    if (gid) {
      const saved = await castLiarVoteRpc(gid, targetWallet);
      if (!saved) {
        setError('Could not cast that vote');
        return;
      }
      votes = saved;
    }
    setGameState((prev) => prev ? { ...prev, liarVotes: votes, voteCount: Object.keys(votes).length } : null);
  }, [gameState]);

  const liarAdvance = useCallback(async () => {
    if (!gameState) return;
    const gid = gameState.gameId;
    const phase = gameState.gamePhase;
    if (phase === 'liar-discuss') {
      const deadline = phaseDeadlineIso('liar-vote');
      setGameState((prev) => prev ? { ...prev, gamePhase: 'liar-vote', phaseDeadlineAt: deadline, liarVotes: {}, voteCount: 0 } : null);
      if (gid) await updateGameStatus(gid, { game_phase: 'liar-vote', phase_deadline_at: deadline, liar_votes: {} });
      return;
    }
    if (phase === 'liar-vote') {
      const deadline = phaseDeadlineIso('liar-reveal');
      if (gid) {
        const revealed = await revealAndScoreLiar(gid);
        if (!revealed) {
          setError('Could not reveal the liar');
          return;
        }
        await updateGameStatus(gid, { phase_deadline_at: deadline });
        setGameState((prev) => prev ? {
          ...prev,
          gamePhase: 'liar-reveal',
          liarWallet: revealed.liar,
          liarVotes: revealed.votes,
          scores: revealed.scores,
          lastRoundDeltas: revealed.deltas,
          scoredRounds: revealed.scoredRounds,
          phaseDeadlineAt: deadline,
        } : null);
      }
      return;
    }
    if (phase === 'liar-reveal') {
      const nextRound = (gameState.currentRound ?? 0) + 1;
      const totalRounds = resolvedRoundCount(gameState.numQuestions, gameState.players.length);
      if (nextRound >= totalRounds) {
        setGameState((prev) => prev ? { ...prev, gameStatus: 'gameover' } : null);
        if (gid) await updateGameStatus(gid, { status: 'gameover' });
        return;
      }
      const nextPlayer = nextHotSeatId(gameState.players, gameState.currentPlayerInHotSeat);
      const history = historyWith(gameState.hotSeatHistory, nextRound, nextPlayer);
      const dealt = gameState.questionMode === 'free-for-all'
        ? dealFromBag(gameState.ffaBag)
        : { mode: 'liar' as const, bag: gameState.ffaBag ?? [] };
      await startRound(gid, { ...gameState, ffaBag: dealt.bag }, nextRound, nextPlayer, dealt.mode, history);
    }
  }, [gameState, startRound]);

  const storytellerAdvance = useCallback(async () => {
    if (!gameState) return;
    const gid = gameState.gameId;
    const currentPhase = gameState.gamePhase;

    if (currentPhase === 'storyteller-prep') {
      return;
    } else if (currentPhase === 'storyteller-telling') {
      const deadline = phaseDeadlineIso('cross-exam');
      setGameState(prev => prev ? { ...prev, gamePhase: 'cross-exam', phaseDeadlineAt: deadline, digDeeper: { lifetime: prev.digDeeper?.lifetime ?? 0 } } : null);
      if (gid) await updateGameStatus(gid, { game_phase: 'cross-exam', phase_deadline_at: deadline, dig_deeper: { lifetime: gameState.digDeeper?.lifetime ?? 0 } });

    } else if (currentPhase === 'cross-exam') {
      const deadline = phaseDeadlineIso('storyteller-voting');
      setGameState(prev => prev ? { ...prev, gamePhase: 'storyteller-voting', votes: {}, voteCount: 0, phaseDeadlineAt: deadline } : null);
      if (gid) await updateGameStatus(gid, { game_phase: 'storyteller-voting', phase_deadline_at: deadline });

    } else if (currentPhase === 'storyteller-voting') {
      const deadline = phaseDeadlineIso('storyteller-reveal');
      if (gid) {
        const revealed = await revealAndScoreStoryteller(gid);
        if (!revealed?.choice) {
          setError('Could not reveal the storyteller round');
          return;
        }
        setGameState(prev => prev ? {
          ...prev,
          gamePhase: 'storyteller-reveal',
          storytellerChoice: revealed.choice,
          scores: revealed.scores,
          lastRoundDeltas: revealed.deltas,
          scoredRounds: revealed.scoredRounds,
          phaseDeadlineAt: deadline,
        } : null);
      } else {
        setGameState(prev => prev ? { ...prev, gamePhase: 'storyteller-reveal', phaseDeadlineAt: deadline } : null);
      }

    } else if (currentPhase === 'storyteller-reveal') {
      const newScores = gameState.scores ?? {};
      const nextRound = (gameState.currentRound ?? 0) + 1;
      const totalRounds = resolvedRoundCount(gameState.numQuestions, gameState.players.length);

      if (nextRound >= totalRounds) {
        setGameState(prev => prev ? { ...prev, gameStatus: 'gameover', scores: newScores } : null);
        if (gid) await updateGameStatus(gid, { status: 'gameover', scores: newScores });
      } else {
        const nextPlayer = nextHotSeatId(gameState.players, gameState.currentPlayerInHotSeat);
        const history = historyWith(gameState.hotSeatHistory, nextRound, nextPlayer);
        const dealt = gameState.questionMode === 'free-for-all'
          ? dealFromBag(gameState.ffaBag)
          : { mode: 'storyteller' as const, bag: gameState.ffaBag ?? [] };
        await startRound(gid, { ...gameState, scores: newScores, ffaBag: dealt.bag }, nextRound, nextPlayer, dealt.mode, history);
      }
    }
  }, [gameState, startRound]);

  // ── Skip Question (Classic Mode — hot seat player skips) ──

  const skipQuestion = useCallback(async () => {
    if (!gameState) return;
    const gid = gameState.gameId;

    const hotSeatWallet = gameState.currentPlayerInHotSeat;
    if (!hotSeatWallet) return;

    const subMode = gameState.classicSubMode ?? 'all-or-nothing';
    const buyIn = gameState.buyInAmount;
    let penalty = 0;

    if (subMode === 'all-or-nothing') {
      penalty = buyIn; // lose entire buy-in
    } else {
      penalty = buyIn * 0.15; // chip-away: lose 15% per skip
    }

    let advanced = false;
    if ((gameState.buyInAmount ?? 0) <= 0) {
      if (gid) {
        advanced = true;
        const nextPlayer = nextHotSeatId(gameState.players, hotSeatWallet);
        const dealt = gameState.questionMode === 'free-for-all'
          ? dealFromBag(gameState.ffaBag)
          : { mode: activeRoundMode(gameState.questionMode, gameState.currentRoundMode), bag: gameState.ffaBag ?? [] };
        const nextIndex = pickQuestionIndex(gameState.spice, gameState.usedQuestionIndices ?? []);
        let data: unknown;
        try {
          data = await callGameAction({
            action: 'pass_and_advance',
            gameId: gid,
            sessionToken: readPlayerSession(gid),
            matchId: gameState.matchId,
            round: gameState.currentRound ?? 0,
            nextHotSeat: nextPlayer,
            questionIndex: nextIndex,
            questionText: questionText(nextIndex),
            roundMode: dealt.mode,
          });
        } catch (err) {
          setError(err instanceof Error ? err.message : 'could not pass');
          return;
        }
        const row = data as { player_credits?: Record<string, number>; pot_raise?: PotRaise; replay?: boolean; advanced?: boolean } | null;
        if (row?.replay) {
          await pollGameState();
          return;
        }
        if (row?.player_credits && row.pot_raise) {
          setGameState((prev) => prev ? { ...prev, playerCredits: row.player_credits!, potRaise: row.pot_raise! } : null);
        }
      } else {
        const paid = payToSkip({
          raise: (gameState.potRaise as PotRaise | null) ?? emptyRaise(),
          coins: gameState.playerCredits ?? freshCoins(gameState.players.map((p) => p.id)),
          hotSeat: hotSeatWallet,
          free: gameState.skipMode === 'chill',
        });
        if (!paid.ok) {
          setError(paid.error);
          return;
        }
        setGameState((prev) => prev ? { ...prev, playerCredits: paid.coins, potRaise: paid.raise } : null);
      }
    }

    // A pass never counts as a lie and does not change points or round stats.
    const currentRound = gameState.currentRound ?? 0;
    const newScores = gameState.scores ?? {};
    const scoredRounds = gameState.scoredRounds ?? [];
    void currentRound;

    if (advanced) {
      await pollGameState();
      return;
    }

    // Advance to next round
    const nextRound = (gameState.currentRound ?? 0) + 1;
    const totalRounds = resolvedRoundCount(gameState.numQuestions, gameState.players.length);

    // Penalty goes into the pot
    const newPot = (gameState.currentPot || 0) + penalty;

    if (nextRound >= totalRounds) {
      if (gid) await updateGameStatus(gid, { status: 'gameover', current_pot: newPot, scores: newScores, scored_rounds: scoredRounds });
      setGameState(prev => prev ? { ...prev, gameStatus: 'gameover', scores: newScores, scoredRounds, currentPot: newPot } : null);
    } else {
      const nextPlayer = nextHotSeatId(gameState.players, hotSeatWallet);
      const history = historyWith(gameState.hotSeatHistory, nextRound, nextPlayer);
      if (gid) await updateGameStatus(gid, { current_pot: newPot, scores: newScores, scored_rounds: scoredRounds });
      setGameState(prev => prev ? { ...prev, scores: newScores, scoredRounds, currentPot: newPot } : null);
      const dealt = gameState.questionMode === 'free-for-all'
        ? dealFromBag(gameState.ffaBag)
        : { mode: activeRoundMode(gameState.questionMode, gameState.currentRoundMode), bag: gameState.ffaBag ?? [] };
      await startRound(gid, { ...gameState, scores: newScores, currentPot: newPot, ffaBag: dealt.bag }, nextRound, nextPlayer, dealt.mode, history);
    }
  }, [gameState, startRound]);

  // ── Bid on Question (Exposer Mode) ──

  const bidOnQuestion = useCallback(async (questionId: string, amount: number) => {
    if (!gameState) return;
    const wallet = walletRef.current;
    const isTestMode = gameState.roomCode === '000-000';
    const myWalletId = isTestMode ? 'test-host' : wallet?.publicKey?.toBase58();
    if (!myWalletId) return;

    const myWallet = myWalletId;
    setGameState(prev => {
      if (!prev) return null;
      const bids = { ...(prev.questionBids ?? {}) };
      bids[questionId] = [...(bids[questionId] ?? []), { wallet: myWallet, amount }];
      return { ...prev, questionBids: bids };
    });

    // Also increment the question's vote count by bid amount (higher bids = more weight)
    // The question with highest total bids wins
    try {
      await voteForQuestionInDB(questionId);
    } catch {
      // non-fatal
    }
  }, [gameState]);

  // ── Cast Stake Vote (Storyteller Mode — vote with your money) ──

  const castStakeVote = useCallback(async (vote: 'transparent' | 'fake', stakeAmount: number) => {
    if (!gameState) return;
    const wallet = walletRef.current;
    const isTestMode = gameState.roomCode === '000-000';
    const myWalletId = isTestMode ? 'test-host' : wallet?.publicKey?.toBase58();
    if (!myWalletId) return;

    const myWallet = myWalletId;

    setGameState(prev => {
      if (!prev) return null;
      const newStakeVotes = { ...(prev.stakeVotes ?? {}) };
      newStakeVotes[myWallet] = { vote, stake: stakeAmount };
      return {
        ...prev,
        stakeVotes: newStakeVotes,
        votes: { ...prev.votes, [myWallet]: vote },
        voteCount: Object.keys(prev.votes).length + (prev.votes[myWallet] ? 0 : 1),
      };
    });

    // Also record in DB as a regular vote for realtime sync
    const gid = gameState.gameId;
    if (gid) {
      try {
        const round = gameState.currentRound ?? 0;
        await insertVote({
          game_id: gid,
          round,
          voter_wallet: myWallet,
          vote,
        });
        const nextStakeVotes = { ...(gameState.stakeVotes ?? {}), [myWallet]: { vote, stake: stakeAmount } };
        await updateGameStatus(gid, { stake_votes: nextStakeVotes });
      } catch (err) {
        console.error('Stake vote error:', err);
      }
    }
  }, [gameState]);

  const endGameNow = useCallback(async () => {
    const gid = gameState?.gameId;
    if (gid) {
      try { await updateGameStatus(gid, { status: 'gameover' }); } catch { /* ignore */ }
    }
    setGameState(prev => prev ? { ...prev, gameStatus: 'gameover' } : null);
  }, [gameState?.gameId]);

  // ── Refresh Players + Game (manual fallback if realtime fails) ──

  const refreshPlayers = useCallback(async () => {
    const gameId = gameIdRef.current;
    const requestGen = roomGenRef.current;
    if (!gameId) return;
    const stillThisRoom = () => canApplyRoomRefresh({
      requestGameId: gameId,
      requestGen,
      currentGameId: gameIdRef.current,
      currentGen: roomGenRef.current,
      previousGameId: gameId,
    });
    try {
      const players = await getPlayersForGame(gameId);

      // Also refresh game status so joiners detect when host starts
      const game = await supabase.from('games').select('*').eq('id', gameId).single();
      const { data: joinRows } = await supabase.from('card_join_requests').select('wallet, name').eq('game_id', gameId);

      if (!stillThisRoom()) return;
      if (game.error || !game.data) {
        setRefreshError('Your saved game may be out of date. We could not refresh it.');
        return;
      }
      setRefreshError(null);

      setGameState(prev => {
        if (!prev || !canApplyRoomRefresh({
          requestGameId: gameId,
          requestGen,
          currentGameId: gameIdRef.current,
          currentGen: roomGenRef.current,
          previousGameId: prev.gameId ?? null,
        })) return prev;
        const hostWallet = prev.hostWallet ?? '';
        const mapped = playerRowsToPlayers(players, hostWallet);
        const gameData = game.data;
        if (prev.gameStatus === 'playing' && gameData?.status === 'waiting') return prev;
        return {
          ...prev,
          players: mapped,
          currentPot: derivePotAmount(mapped, prev.buyInAmount, gameData?.current_pot, prev.currentPot),
          totalVotes: mapped.length,
          // Sync game status from DB
          ...(gameData ? {
            gameStatus: gameData.status,
            currentPlayerInHotSeat: gameData.current_hot_seat_player,
            gamePhase: gameData.game_phase as GamePhase || prev.gamePhase,
            currentRound: gameData.current_round ?? prev.currentRound,
            questionOptions: gameData.question_options ?? prev.questionOptions,
            questionPickVotes: gameData.question_pick_votes ?? prev.questionPickVotes,
            joinRequests: (joinRows ?? prev.joinRequests ?? []) as Array<{ wallet: string; name: string }>,
          } : {}),
        };
      });
    } catch (err) {
      console.error('refreshPlayers error:', err);
      if (gameIdRef.current === gameId && roomGenRef.current === requestGen) {
        setRefreshError('Your saved game may be out of date. We could not refresh it.');
      }
    }
  }, []);

  // ── Poll Game State (master fallback for dead Realtime) ──

  const pollGameState = useCallback(async () => {
    const gameId = gameIdRef.current;
    const requestGen = roomGenRef.current;
    if (!gameId) return;
    const stillThisRoom = (previousGameId: string | null = gameId) => canApplyRoomRefresh({
      requestGameId: gameId,
      requestGen,
      currentGameId: gameIdRef.current,
      currentGen: roomGenRef.current,
      previousGameId,
    });
    try {
      // Fetch game, players, and votes for current round in parallel
      const [gameRes, playersRes] = await Promise.all([
        supabase.from('games').select('*').eq('id', gameId).single(),
        getPlayersForGame(gameId),
      ]);

      if (!stillThisRoom()) return;
      const game = gameRes.data;
      if (!gameRes.error && game && walletRef.current?.publicKey?.toBase58() === game.host_wallet) {
        await callGameAction({ action: 'touch_host', gameId, sessionToken: readPlayerSession(gameId) });
      }
      if (gameRes.error || !game) {
        setRefreshError('Your saved game may be out of date. We could not refresh it.');
        return;
      }
      const { data: joinRows } = await supabase.from('card_join_requests').select('wallet, name').eq('game_id', gameId);
      if (joinRows) game.join_requests = joinRows as Array<{ wallet: string; name: string }>;

      // Fetch votes — current round during play, ALL rounds on game over
      const currentRound = game.current_round ?? 0;
      let votesRes: VoteRow[];
      let allVotes: VoteRow[] | null = null;
      if (game.status === 'gameover') {
        const { data } = await supabase.from('votes').select('*').eq('game_id', gameId).eq('match_id', (game as { match_id?: string }).match_id ?? '').order('round', { ascending: true });
        allVotes = (data ?? []) as VoteRow[];
        votesRes = allVotes.filter(v => v.round === currentRound);
      } else {
        votesRes = await getVotesForRound(gameId, currentRound, (game as { match_id?: string }).match_id);
      }

      const [questions, questionVotes] = await Promise.all([
        getQuestionsForRound(gameId, currentRound, (game as { match_id?: string }).match_id).catch(() => []),
        getQuestionVotesForRound(gameId, currentRound, (game as { match_id?: string }).match_id).catch(() => ({})),
      ]);
      const myWallet = walletRef.current?.publicKey?.toBase58() ?? '';
      if (game.status === 'waiting' && myWallet) {
        await bindPlayerSession(gameId, myWallet).catch(() => undefined);
      }
      const secretChoice = await getStorytellerChoice(gameId, myWallet).catch(() => null);
      let liarRole = game.game_phase === 'liar-discuss' || game.game_phase === 'liar-vote' || game.game_phase === 'liar-reveal'
        ? await getLiarRole(gameId).catch(() => null)
        : null;
      if (liarRole === null && myWallet && (game.game_phase === 'liar-discuss' || game.game_phase === 'liar-vote' || game.game_phase === 'liar-reveal')) {
        await bindPlayerSession(gameId, myWallet).catch(() => undefined);
        liarRole = await getLiarRole(gameId).catch(() => null);
      }

      if (!stillThisRoom()) return;
      setRefreshError(null);

      setGameState(prev => {
        if (!prev || !stillThisRoom(prev.gameId ?? null)) return prev;
        if (prev.gameStatus === 'playing' && game.status === 'waiting') return prev;
        const hostWallet = prev.hostWallet ?? '';
        const mapped = playerRowsToPlayers(playersRes, hostWallet);
        const hotSeat = (game.current_hot_seat_player as string | null) ?? prev.currentPlayerInHotSeat;
        const seatedNow = mapped.some((player) => player.id === hotSeat) || !prev.players.some((player) => player.id === hotSeat)
          ? (mapped.length ? mapped : prev.players)
          : prev.players;
        const patch = sharedFieldsFromRow(game as GameRow, prev);

        const voteMap: Record<string, 'transparent' | 'fake'> = {};
        votesRes.forEach((v: VoteRow) => { voteMap[v.voter_wallet] = v.vote; });

        const roundChanged = currentRound !== (prev.currentRound ?? 0);
        let newScores = (game.scores as GameState['scores']) ?? prev.scores ?? {};

        // Keep stored per-mode scores. Rebuilding from Classic vote tallies
        // overwrites Storyteller and Free-for-all results on Game Over.
        if (game.status !== 'gameover') {
          const hotSeatWallet = game.current_hot_seat_player;
          const eligibleVoters = eligibleVoterCount(mapped, currentRound, hotSeatWallet);
          const votesNeeded = Math.max(eligibleVoters, 1);
          const phase = game.game_phase ?? '';
          if (
            votesRes.length >= votesNeeded
            && hotSeatWallet
            && (phase === 'voting-honesty' || phase === 'voting')
            && !(phase.startsWith('storyteller-'))
          ) {
            if (!alreadyScoredRound((game.scored_rounds as number[] | null) ?? prev.scoredRounds, currentRound)) {
              newScores = applyClassicHonestyScore(
                newScores,
                hotSeatWallet,
                votesRes,
                roundMultiplier(currentRound, resolvedRoundCount(game.num_questions ?? 0, mapped.length)),
              );
              const scoredRounds = markRoundScored((game.scored_rounds as number[] | null) ?? prev.scoredRounds, currentRound);
              if (gameId && prev.hostWallet === myWallet) {
                void updateGameStatus(gameId, { scores: newScores, scored_rounds: scoredRounds });
              }
              return {
                ...prev,
                ...patch,
                players: mapped,
                currentPot: derivePotAmount(mapped, prev.buyInAmount, game.current_pot, prev.currentPot),
                totalVotes: mapped.length,
                scores: newScores,
                scoredRounds,
                submittedQuestions: mapQuestions(questions),
                questionVotes,
                storytellerChoice: game.game_phase === 'storyteller-reveal'
                  ? (game.storyteller_choice ?? secretChoice ?? prev.storytellerChoice ?? null)
                  : (secretChoice ?? (myWallet === game.current_hot_seat_player ? prev.storytellerChoice : null) ?? null),
                ...(roundChanged ? { votes: {}, voteCount: 0 } : { votes: voteMap, voteCount: votesRes.length }),
              };
            }
          }
        }

        const reveal = game.game_phase === 'storyteller-reveal';
        const storytellerChoice = reveal
          ? (game.storyteller_choice ?? secretChoice ?? prev.storytellerChoice ?? null)
          : (secretChoice ?? (myWallet === game.current_hot_seat_player ? prev.storytellerChoice : null) ?? null);

        return {
          ...prev,
          ...patch,
          players: seatedNow,
          currentPot: derivePotAmount(seatedNow, prev.buyInAmount, game.current_pot, prev.currentPot),
          totalVotes: seatedNow.length,
          scores: newScores,
          submittedQuestions: mapQuestions(questions),
          questionVotes,
          storytellerChoice,
          liarIsMe: liarRole ?? (currentRound !== (prev.currentRound ?? 0) ? null : (prev.liarIsMe ?? null)),
          liarWallet: game.game_phase === 'liar-reveal' ? ((game.liar_wallet as string | null) ?? prev.liarWallet ?? null) : null,
          liarVotes: (game.liar_votes as Record<string, string> | null) ?? prev.liarVotes ?? {},
          ...(roundChanged ? { votes: {}, voteCount: 0 } : { votes: voteMap, voteCount: votesRes.length }),
        };
      });


    } catch (err) {
      console.error('[pollGameState] error:', err);
      if (gameIdRef.current === gameId && roomGenRef.current === requestGen) {
        setRefreshError('Your saved game may be out of date. We could not refresh it.');
      }
    }
  }, []);

  // ── Leave Game (remove player from DB + reset local) ────

  const readyUp = useCallback(async () => {
    const wallet = walletRef.current;
    const gameId = gameIdRef.current;
    if (!wallet || !gameId) return;
    try {
      // If there's a buy-in, pay now
      const gs = gameStateRef.current;
      if (gs && gs.buyInAmount > 0 && solStakesAllowed() && gs.hostWallet) {
        const hostPubkey = new PublicKey(gs.hostWallet);
        const buyInLamports = Math.round(gs.buyInAmount * LAMPORTS_PER_SOL);
        if (wallet.publicKey.toBase58() !== gs.hostWallet) {
          if (USE_ESCROW) {
            // Trustless: buy-in goes to escrow PDA, not host wallet
            const [gamePDA] = deriveEscrowGamePDA(hostPubkey, gs.roomCode ?? '');
            await joinGameEscrow(wallet, gamePDA);
          } else {
            // Direct transfer: route through MagicBlock for faster confirmations
            try {
              await buyInViaMagicBlock(wallet, hostPubkey, buyInLamports);
            } catch (mbErr) {
              console.warn('[MagicBlock] ER buy-in failed, falling back:', mbErr);
              await joinGameOnChainWithAmount(wallet, hostPubkey, buyInLamports);
            }
          }
        }
      }
      await readyUpPlayer(gameId, wallet.publicKey.toBase58());
      setGameState(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          players: prev.players.map(p =>
            p.id === wallet.publicKey.toBase58() ? { ...p, isReady: true } : p
          ),
        };
      });
    } catch (err) {
      console.error('Ready up failed:', err);
      const msg = errorMessage(err, 'Failed to ready up');
      setError(msg);
      // Re-throw so the UI can show the error and re-enable the button
      throw new Error(msg);
    }
  }, []);

  const leaveGame = useCallback(async () => {
    const wallet = walletRef.current;
    const gameId = gameIdRef.current;
    if (wallet && gameId) {
      try {
        const gs = gameStateRef.current;
        const isHost = wallet.publicKey.toBase58() === gs?.hostWallet;

        // If host leaves, refund all readied players first
        if (isHost && gs && gs.buyInAmount > 0) {
          // Escrow: cancel the game on-chain first (program allows refunds in
          // both Waiting and Cancelled states), so no new joins can land.
          if (USE_ESCROW && gs.hostWallet) {
            try {
              const hostPubkey = new PublicKey(gs.hostWallet);
              const [gamePDA] = deriveEscrowGamePDA(hostPubkey, gs.roomCode ?? '');
              await cancelGameEscrow(wallet, gamePDA);
            } catch (cancelErr) {
              console.warn('[hostLeave] On-chain cancel failed (game may have started):', cancelErr);
            }
          }
          const readiedPlayers = gs.players.filter(
            p => p.isReady && p.id !== gs.hostWallet
          );
          for (const player of readiedPlayers) {
            try {
              const playerPubkey = new PublicKey(player.id);
              if (USE_ESCROW) {
                const hostPubkey = new PublicKey(gs.hostWallet!);
                const [gamePDA] = deriveEscrowGamePDA(hostPubkey, gs.roomCode ?? '');
                await refundPlayerEscrow(wallet, gamePDA, playerPubkey);
              } else {
                const lamports = Math.round(gs.buyInAmount * LAMPORTS_PER_SOL);
                await joinGameOnChainWithAmount(wallet, playerPubkey, lamports);
              }
            } catch (err) {
              console.warn(`[hostLeave] Failed to refund ${player.name}:`, err);
            }
          }
        }

        // Remove player from DB
        await callGameAction({
          action: 'leave_player',
          gameId,
          sessionToken: readPlayerSession(gameId),
        });

        // If host leaves, cancel the game so all clients get notified
        if (isHost) {
          // Broadcast host leaving so players get it immediately
          if (channelRef.current) {
            channelRef.current.send({
              type: 'broadcast',
              event: 'host_leaving',
              payload: {},
            });
          }

          await updateGameStatus(gameId, { status: 'cancelled' });
        }
      } catch (err) {
        console.warn('Failed to remove player from DB:', err);
      }
    }
    // Then reset local state
    if (channelRef.current) {
      unsubscribeFromGame(channelRef.current);
      channelRef.current = null;
    }
    commitRoom(null);
    setGameState(null);
    setError(null);
    setLoading(false);
  }, []);

  // ── Leave Request (player asks host for refund) ─────────

  const requestLeave = useCallback(() => {
    const channel = channelRef.current;
    const wallet = walletRef.current;
    const gs = gameStateRef.current;
    if (!channel || !wallet || !gs) return;
    const playerName = gs.players.find(p => p.id === wallet.publicKey.toBase58())?.name ?? 'Player';
    channel.send({
      type: 'broadcast',
      event: 'leave_request',
      payload: { wallet: wallet.publicKey.toBase58(), name: playerName },
    });
  }, []);

  const approveLeave = useCallback(async (playerWallet: string) => {
    const wallet = walletRef.current;
    const gameId = gameIdRef.current;
    const gs = gameStateRef.current;
    if (!wallet || !gameId || !gs) return;

    // Refund the player's buy-in
    if (gs.buyInAmount > 0) {
      try {
        const playerPubkey = new PublicKey(playerWallet);
        if (USE_ESCROW && gs.hostWallet) {
          const hostPubkey = new PublicKey(gs.hostWallet);
          const [gamePDA] = deriveEscrowGamePDA(hostPubkey, gs.roomCode ?? '');
          await refundPlayerEscrow(wallet, gamePDA, playerPubkey);
        } else {
          const lamports = Math.round(gs.buyInAmount * LAMPORTS_PER_SOL);
          await joinGameOnChainWithAmount(wallet, playerPubkey, lamports);
        }
      } catch (err) {
        console.warn('[approveLeave] Refund failed:', err);
      }
    }

    // Remove player from DB
    try {
      await callGameAction({
        action: 'leave_player',
        gameId,
        sessionToken: readPlayerSession(gameId),
        target: playerWallet,
      });
    } catch (err) {
      console.warn('[approveLeave] Remove failed:', err);
    }

    // Notify the player they've been approved via broadcast
    if (channelRef.current) {
      channelRef.current.send({
        type: 'broadcast',
        event: 'leave_approved',
        payload: { wallet: playerWallet },
      });
    }

    // Remove from leave requests
    setLeaveRequests(prev => prev.filter(w => w !== playerWallet));
  }, []);

  // ── Reset ──────────────────────────────────────────────

  // ── Solo Test Mode ──────────────────────────────────────
  // Creates a fully local game with fake players. No wallet, no Supabase.
  // Use this to test the full game flow by yourself.

  const TEST_PLAYERS: Player[] = [
    { id: 'test-host', name: 'you (host)', balance: 0, isHost: true, walletAddress: 'test-host', isReady: true },
    { id: 'test-p1', name: 'alex', balance: 0, isHost: false, walletAddress: 'test-p1', isReady: true },
    { id: 'test-p2', name: 'jordan', balance: 0, isHost: false, walletAddress: 'test-p2', isReady: true },
    { id: 'test-p3', name: 'sam', balance: 0, isHost: false, walletAddress: 'test-p3', isReady: true },
  ];

  const createTestGame = useCallback((questionMode: QuestionMode = 'classic', classicSubMode?: ClassicSubMode) => {
    const roomCode = '000-000';
    const qIdx = pickEscalatedQuestionIndex('mild', [], 0, TEST_PLAYERS.length);
    const isClassicStart = questionMode === 'classic' || questionMode === 'free-for-all';
    commitRoom(null);
    setGameState({
      roomCode,
      roomName: 'Test Room',
      buyInAmount: 0,
      spice: 'mild',
      players: TEST_PLAYERS,
      currentPot: 0,
      gameStatus: 'playing',
      currentQuestion: questionMode === 'storyteller' ? 'Tell us about the craziest thing you\'ve ever done on a dare.' : isClassicStart ? questionText(qIdx) : '',
      currentPlayerInHotSeat: 'test-p1',
      votes: {},
      voteCount: 0,
      totalVotes: TEST_PLAYERS.length,
      winner: null,
      hostWallet: 'test-host',
      questionMode,
      payoutMode: 'split-pot',
      numQuestions: TEST_PLAYERS.length,
      submittedQuestions: [],
      questionVotes: {},
      gamePhase: questionMode === 'storyteller' ? 'storyteller-prep' : questionMode === 'exposer' ? 'submitting-questions' : 'answering',
      currentRound: 0,
      scores: {},
      classicSubMode: questionMode === 'classic' ? (classicSubMode ?? 'all-or-nothing') : undefined,
      stakeVotes: {},
      questionBids: {},
      usedQuestionIndices: isClassicStart ? [qIdx] : [],
      currentRoundMode: questionMode === 'free-for-all' ? 'classic' : undefined,
      hostPlays: true,
      playerCredits: Object.fromEntries(TEST_PLAYERS.map((p) => [p.id, STARTER_PLAY_CREDITS])),
      storytellerPrompt: questionMode === 'storyteller' ? 'Tell us about the craziest thing you\'ve ever done on a dare.' : undefined,
      storytellerChoice: null,
    });
    setError(null);
  }, []);

  // Auto-vote from all non-hot-seat players (simulates the full round)
  const testAutoVote = useCallback(() => {
    if (!gameState) return;
    const hotSeat = gameState.currentPlayerInHotSeat;
    const voters = TEST_PLAYERS.filter(p => p.id !== hotSeat);

    // Simulate votes with staggered timing
    voters.forEach((fp, i) => {
      const isLast = i === voters.length - 1;
      setTimeout(() => {
        setGameState(prev => {
          if (!prev) return null;
          const vote: 'transparent' | 'fake' = Math.random() > 0.4 ? 'transparent' : 'fake';
          const newVotes = { ...prev.votes, [fp.id]: vote };
          // On the final vote, also fold this round's tally into scores so the
          // gameover leaderboard isn't empty (real mode does this via realtime).
          let newScores = prev.scores ?? {};
          if (isLast) {
            const hotSeatWallet = prev.currentPlayerInHotSeat;
            if (hotSeatWallet) {
              const transparentVotes = Object.values(newVotes).filter(v => v === 'transparent').length;
              const fakeVotes = Object.values(newVotes).filter(v => v === 'fake').length;
              const existing = newScores[hotSeatWallet] ?? { transparent: 0, fake: 0, rounds: 0 };
              newScores = {
                ...newScores,
                [hotSeatWallet]: {
                  transparent: existing.transparent + transparentVotes,
                  fake: existing.fake + fakeVotes,
                  rounds: (existing.rounds ?? 0) + 1,
                },
              };
            }
          }
          return { ...prev, votes: newVotes, voteCount: Object.keys(newVotes).length, scores: newScores };
        });
      }, (i + 1) * 600);
    });
  }, [gameState]);

  const resetGame = useCallback(() => {
    if (channelRef.current) {
      unsubscribeFromGame(channelRef.current);
      channelRef.current = null;
    }
    commitRoom(null);
    setGameState(null);
    setError(null);
    setLoading(false);
  }, []);

  // ── Prediction Market ────────────────────────────────────

  const placePrediction = useCallback(async (
    predictedWallet: string,
    amountSol: number,
    bettorName: string,
  ): Promise<boolean> => {
    const wallet = walletRef.current;
    const gameId = gameIdRef.current;
    if (!gameId) { setError('No active game'); return false; }

    const amountLamports = Math.round(amountSol * LAMPORTS_PER_SOL);

    try {
      setLoading(true);
      setError(null);

      // On-chain: send prediction SOL to the game host as escrow
      if (wallet && amountLamports > 0) {
        const hostWallet = gameState?.hostWallet;
        if (hostWallet && hostWallet !== wallet.publicKey.toBase58()) {
          try {
            await joinGameOnChainWithAmount(wallet, new PublicKey(hostWallet), amountLamports);
          } catch { /* non-fatal — prediction still recorded in DB */ }
        }
      }

      // Off-chain: record prediction in Supabase
      await placePredictionInDB({
        game_id: gameId,
        bettor_wallet: wallet?.publicKey.toBase58() ?? 'anonymous',
        bettor_name: bettorName,
        predicted_winner_wallet: predictedWallet,
        amount_lamports: amountLamports,
      });

      // Refresh predictions
      const updated = await getPredictionsForGame(gameId);
      setPredictions(updated);
      return true;
    } catch (err) {
      setError(errorMessage(err, 'Failed to place prediction'));
      return false;
    } finally {
      setLoading(false);
    }
  }, [gameState]);

  const distributePredictions = useCallback(async (winnerWallet: string): Promise<void> => {
    const wallet = walletRef.current;
    const gameId = gameIdRef.current;
    if (!wallet || !gameId) return;

    const unsettled = predictions.filter(p => !p.settled);
    const correctBets = unsettled.filter(p => p.predicted_winner_wallet === winnerWallet);

    if (!correctBets.length) {
      // Nobody predicted correctly — host keeps the prediction pot
      await settlePredictions(gameId);
      return;
    }

    // Full prediction pot (all bets — correct + incorrect)
    const fullPot = unsettled.reduce((sum, p) => sum + p.amount_lamports, 0);
    // Split proportionally by bet size among correct predictors
    const correctTotal = correctBets.reduce((sum, p) => sum + p.amount_lamports, 0);

    try {
      for (const bet of correctBets) {
        // Proportional share: (their bet / total correct bets) × full pot
        const share = Math.floor((bet.amount_lamports / correctTotal) * fullPot);
        if (share > 0 && bet.bettor_wallet !== wallet.publicKey.toBase58()) {
          try {
            const { joinGameOnChainWithAmount } = await import('../lib/anchor');
            await joinGameOnChainWithAmount(wallet, new PublicKey(bet.bettor_wallet), share);
          } catch (sendErr) {
            console.warn(`[predictions] Failed to send to ${bet.bettor_wallet}:`, sendErr);
          }
        }
      }
      await settlePredictions(gameId);
      const updated = await getPredictionsForGame(gameId);
      setPredictions(updated);
    } catch (err) {
      console.error('distributePredictions:', err);
    }
  }, [predictions]);

  // Also load predictions when game is loaded from DB
  useEffect(() => {
    const gameId = gameIdRef.current;
    if (gameId && gameState?.gameId === gameId && predictions.length === 0) {
      getPredictionsForGame(gameId).then(setPredictions).catch(() => {});
    }
  }, [gameState?.gameId]);

  // ── Simulate (noop in real mode, kept for compat) ──────

  const simulateAutoPlay = useCallback(() => {
    // In real multiplayer, other players vote on their own devices
    // This is kept as a no-op for interface compatibility
  }, []);

  const endGrilling = useCallback(async () => {
    const state = gameStateRef.current;
    if (!state) return;
    if (state.gamePhase !== 'cross-exam') return;
    const gid = state.gameId;
    const nextPhase = (state.currentRoundMode === 'storyteller' || state.questionMode === 'storyteller')
      ? 'storyteller-voting'
      : 'voting-honesty';
    const deadline = phaseDeadlineIso(nextPhase);
    if (gid) await updateGameStatus(gid, { game_phase: nextPhase, phase_deadline_at: deadline });
    setGameState((prev) => prev ? { ...prev, gamePhase: nextPhase, phaseDeadlineAt: deadline, votes: {}, voteCount: 0 } : null);
  }, []);

  const lockVotes = useCallback(async () => {
    const state = gameStateRef.current;
    if (!state) return;
    if ((state.voteCount ?? 0) < 1 && remainingSeconds(state.phaseDeadlineAt, 0) > 0) return;
    if (state.gamePhase === 'storyteller-voting') {
      await storytellerAdvance();
      return;
    }
    if (state.gamePhase === 'voting-honesty') {
      await advanceHotTakePhase();
    }
  }, [advanceHotTakePhase, storytellerAdvance]);

  const playDigDeeper = useCallback(async (strong = false) => {
    const state = gameStateRef.current;
    if (!state || !['cross-exam', 'storyteller-telling', 'liar-discuss'].includes(state.gamePhase ?? '')) return;
    if ((state.digDeeper?.used ?? []).length > 0) return;
    const lifetime = state.digDeeper?.lifetime ?? 0;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!wallet) return;
    const used = state.digDeeper?.used ?? [];
    const extra = state.digDeeper?.extra ?? {};
    const already = used.length > 0;
    let credits = state.playerCredits ?? {};
    if (already) return;
    if (lifetime > 0) {
      if (creditsOf(credits, wallet) < DIG_DEEPER_COST) {
        setError('Need 10 tokens to crack the glass');
        return;
      }
      credits = addCredits(credits, wallet, -DIG_DEEPER_COST);
    }
    const prompts = [
      'tell it backwards.',
      'say it in one sentence.',
      'what happened right before?',
      'who else knows?',
      'look someone in the eye and repeat it.',
      'say the part you left out.',
    ];
    const name = state.players.find((p) => p.id === wallet)?.name ?? 'someone';
    const digDeeper = {
      used: [...used, wallet],
      extra,
      callout: { wallet, name },
      prompt: prompts[Math.floor(Math.random() * prompts.length)] ?? prompts[0],
      crackedAt: Date.now(),
      lifetime: lifetime + 1,
    };
    const extraSeconds = strong ? 20 : 10;
    if (strong) digDeeper.prompt = `the card asks: ${digDeeper.prompt}`;
    const deadline = state.phaseDeadlineAt
      ? new Date(Date.parse(state.phaseDeadlineAt) + extraSeconds * 1000).toISOString()
      : phaseDeadlineIso(state.gamePhase, extraSeconds);
    const gid = state.gameId;
    if (gid) await updateGameStatus(gid, { dig_deeper: digDeeper, phase_deadline_at: deadline, player_credits: credits });
    setGameState((prev) => prev ? { ...prev, digDeeper, phaseDeadlineAt: deadline, playerCredits: credits } : null);
  }, []);

  const persistCoins = async (coins: Record<string, number>, raise: PotRaise, powerups?: GameState['powerupState']) => {
    const gid = gameStateRef.current?.gameId;
    if (gid) {
      await updateGameStatus(gid, {
        player_credits: coins,
        pot_raise: raise as unknown as Record<string, unknown>,
        ...(powerups ? { powerup_state: powerups as unknown as Record<string, unknown> } : {}),
      });
    }
    setGameState((prev) => prev ? { ...prev, playerCredits: coins, potRaise: raise, ...(powerups ? { powerupState: powerups } : {}) } : null);
  };

  const offerAnswer = useCallback(async (amount: number) => {
    const state = gameStateRef.current;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!state || !wallet || !state.currentPlayerInHotSeat) return;
    if (state.gameId) {
      let data: unknown;
      try {
        data = await callGameAction({
          action: 'offer_pot',
          gameId: state.gameId,
          wallet,
          sessionToken: readPlayerSession(state.gameId),
          amount,
          matchId: state.matchId,
          round: state.currentRound ?? 0,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'could not place the offer');
        return;
      }
      const row = data as { player_credits?: Record<string, number>; pot_raise?: PotRaise } | null;
      if (row?.player_credits && row.pot_raise) {
        setGameState((prev) => prev ? { ...prev, playerCredits: row.player_credits!, potRaise: row.pot_raise! } : null);
      }
      return;
    }
    const result = offerCoins({
      raise: (state.potRaise as PotRaise | null) ?? emptyRaise(),
      coins: state.playerCredits ?? {},
      wallet,
      amount,
      hotSeat: state.currentPlayerInHotSeat,
    });
    if (!result.ok) { setError(result.error); return; }
    await persistCoins(result.coins, result.raise);
  }, []);

  const takeOffer = useCallback(async () => {
    const state = gameStateRef.current;
    if (!state?.currentPlayerInHotSeat) return;
    if (state.gameId) {
      let data: unknown;
      try {
        data = await callGameAction({
          action: 'collect_offer',
          gameId: state.gameId,
          sessionToken: readPlayerSession(state.gameId),
          matchId: state.matchId,
          round: state.currentRound ?? 0,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'could not collect the offer');
        return;
      }
      const row = data as { player_credits?: Record<string, number>; pot_raise?: PotRaise; game_phase?: string } | null;
      if (row) setGameState((prev) => prev ? { ...prev, playerCredits: row.player_credits ?? prev.playerCredits, potRaise: row.pot_raise ?? prev.potRaise, gamePhase: 'cross-exam' } : null);
      return;
    }
    const next = takeBounty({
      raise: (state.potRaise as PotRaise | null) ?? emptyRaise(),
      coins: state.playerCredits ?? {},
      hotSeat: state.currentPlayerInHotSeat,
    });
    await persistCoins(next.coins, next.raise);
    await advanceHotTakePhase();
  }, [advanceHotTakePhase]);

  const declineOffer = useCallback(async () => {
    const state = gameStateRef.current;
    if (!state) return;
    const next = declineBounty({
      raise: (state.potRaise as PotRaise | null) ?? emptyRaise(),
      coins: state.playerCredits ?? {},
    });
    await persistCoins(next.coins, next.raise);
  }, []);

  const playPowerup = useCallback(async (cardId: string, accepted?: { powerup_state?: GameState['powerupState']; hot_seat?: string | null; pot_raise?: PotRaise | null; dig_deeper?: GameState['digDeeper']; phase_deadline_at?: string | null }) => {
    const state = gameStateRef.current;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!state || !wallet) return;
    const round = state.currentRound ?? 0;
    const plays = (state.powerupState?.plays ?? []) as PowerupPlay[];
    if (accepted?.powerup_state) {
      setGameState((prev) => prev ? {
        ...prev,
        powerupState: accepted.powerup_state ?? prev.powerupState,
        currentPlayerInHotSeat: accepted.hot_seat ?? prev.currentPlayerInHotSeat,
        potRaise: accepted.pot_raise ?? prev.potRaise,
        digDeeper: accepted.dig_deeper ?? prev.digDeeper,
        phaseDeadlineAt: accepted.phase_deadline_at ?? prev.phaseDeadlineAt,
      } : null);
      return;
    }
    if (plays.some((play) => play.cardId === cardId && play.playerWallet === wallet && play.round === round)) {
      return;
    }
    if (!canPlayPowerup({ plays, wallet, round })) {
      setError('one power-up a round, two a game');
      return;
    }
    const hand = (state.powerupState?.hands?.[wallet] ?? []) as PowerupCard[];
    const card = hand.find((c) => c.id === cardId);
    if (!card) { setError('you do not have that card'); return; }
    const kind = card.kind;
    let coins = state.playerCredits ?? {};
    let raise = (state.potRaise as PotRaise | null) ?? emptyRaise();
    if (kind === 'double') {
      const doubled = doubleOffer({ raise, coins, wallet });
      if (!doubled.ok) { setError(doubled.error); return; }
      coins = doubled.coins;
      raise = doubled.raise;
    }
    if (kind === 'reverse') {
      const next = reverseTarget({
        hotSeat: state.currentPlayerInHotSeat ?? '',
        author: state.winningQuestionAuthor,
        players: state.players,
      });
      if (!next) {
        setError('no one to reverse to');
        return;
      }
      if (state.gameId) await updateGameStatus(state.gameId, { current_hot_seat_player: next });
      setGameState((prev) => prev ? { ...prev, currentPlayerInHotSeat: next } : null);
    }
    if (kind === 'crack') {
      if (!['cross-exam', 'storyteller-telling', 'liar-discuss'].includes(state.gamePhase ?? '')) {
        setError('crack the glass during the grill');
        return;
      }
      await playDigDeeper(true);
    }
    const nextPlays = [...plays, { cardId: card.id, playerWallet: wallet, round, kind }];
    const hands = { ...(state.powerupState?.hands ?? {}), [wallet]: hand.filter((c) => c.id !== card.id) };
    const powerups = { hands, plays: nextPlays, circulated: false };
    const receipt = state.gameId ? `${state.gameId}:${card.id}:${wallet}:${round}` : `${card.id}:${round}`;
    if (state.gameId) {
      const roster = state.powerupState?.roster ?? state.players.map((p) => p.id);
      if (!roster.includes(wallet)) {
        setError('only the starting table can play a card');
        return;
      }
      const { data: owned } = await supabase.from('powerup_cards').select('owner_wallet, game_key').eq('id', card.id).maybeSingle();
      if (owned?.game_key) {
        setError('game-key cards never circulate');
        return;
      }
      if (owned && owned.owner_wallet !== wallet) {
        setError('this card is not in your hand');
        return;
      }
    }
    void receipt;
    const archive = { ...(state.powerupState?.archive ?? {}) };
    archive[wallet] = [...(archive[wallet] ?? []), card];
    await persistCoins(coins, raise, { ...powerups, archive, roster: state.powerupState?.roster });
  }, [playDigDeeper]);

  const circulatePowerups = useCallback(async () => {
    const state = gameStateRef.current;
    if (!state?.powerupState || state.powerupState.circulated) return;
    const table = state.powerupState.roster?.length ? state.powerupState.roster : state.players.map((p) => p.id);
    if (table.length < 3) return;
    if (state.gameId) {
      if (!SUPABASE_FUNCTIONS_URL) return;
      const { SUPABASE_ANON_KEY } = await import('../lib/config');
      const settled = await fetch(`${SUPABASE_FUNCTIONS_URL}/powerup-settle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SUPABASE_ANON_KEY}`, apikey: SUPABASE_ANON_KEY, 'x-privy-token': (await accessToken()) ?? '' },
        body: JSON.stringify({ gameId: state.gameId }),
      }).then((res) => res.json()).catch(() => null) as { powerups?: GameState['powerupState'] } | null;
      if (settled?.powerups) {
        const ids = (settled.powerups.draws ?? []).map((d) => d.cardId);
        const { data } = ids.length ? await supabase.from('powerup_cards').select('*').in('id', ids) : { data: [] };
        const byId = new Map((data ?? []).map((row) => [String(row.id), row]));
        const stamp = (cards: Array<Record<string, unknown>> | undefined) => (cards ?? []).map((card) => {
          const row = byId.get(String(card.id));
          if (!row) return card;
          return {
            ...card,
            serial: String(row.serial ?? card.serial ?? ''),
            gamesPlayed: Number(row.games_played ?? card.gamesPlayed ?? 0),
            tablesPlayed: Number(row.tables_played ?? card.tablesPlayed ?? 0),
            uses: Number(row.uses ?? card.uses ?? 0),
          };
        });
        const hands = Object.fromEntries(Object.entries(settled.powerups.hands ?? {}).map(([id, cards]) => [id, stamp(cards as Array<Record<string, unknown>>)]));
        const archive = Object.fromEntries(Object.entries(settled.powerups.archive ?? {}).map(([id, cards]) => [id, stamp(cards as Array<Record<string, unknown>>)]));
        const powerups = { ...settled.powerups, hands, archive };
        if (state.gameId) await updateGameStatus(state.gameId, { powerup_state: powerups as unknown as Record<string, unknown> });
        setGameState((prev) => prev ? { ...prev, powerupState: powerups as GameState['powerupState'] } : null);
        return;
      }
      return;
    }
    const hands = { ...(state.powerupState.hands ?? {}) };
    const draws = [...(state.powerupState.draws ?? [])];
    for (const play of state.powerupState.plays ?? []) {
      if (state.gameId) {
        const { data: logged } = await supabase.from('powerup_draws').select('recipient, seed').eq('game_id', state.gameId).eq('card_id', play.cardId).maybeSingle();
        if (logged?.recipient) continue;
      }
      const owner = Object.values(hands).flat().find((c) => c.id === play.cardId)
        ?? (state.powerupState.archive?.[play.playerWallet] ?? []).find((c) => c.id === play.cardId)
        ?? starterCards(play.playerWallet, 1).find((c) => c.kind === play.kind);
      if (!owner) continue;
      const seed = `${state.gameId ?? 'local'}:${play.cardId}`;
      const moved = circulateCard({
        card: owner as PowerupCard,
        playedBy: play.playerWallet,
        table,
        random: undefined,
      });
      const drawn = moved.ownerWallet;
      draws.push({ cardId: play.cardId, from: play.playerWallet, to: drawn, seed });
      if (state.gameId) {
        await supabase.from('powerup_draws').insert({ game_id: state.gameId, card_id: play.cardId, seed, recipient: drawn });
      }
      for (const id of Object.keys(hands)) hands[id] = (hands[id] ?? []).filter((c) => c.id !== moved.id);
      hands[moved.ownerWallet] = [...(hands[moved.ownerWallet] ?? []), moved];
      if (state.gameId) {
        await supabase.from('powerup_cards').update({
          owner_wallet: moved.ownerWallet,
          games_played: moved.gamesPlayed,
          tables_played: moved.tablesPlayed,
          uses: moved.uses,
        }).eq('id', moved.id);
        await supabase.from('powerup_plays').update({ circulated_to: moved.ownerWallet }).eq('game_id', state.gameId).eq('card_id', moved.id);
        await fetch(`${SUPABASE_FUNCTIONS_URL}/powerup-chain`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'transfer', cardId: moved.id, recipient: moved.ownerWallet }),
        }).catch(() => undefined);
      }
    }
    const powerups = { ...state.powerupState, hands, draws, circulated: true, settledAt: Date.now(), revealUntil: Date.now() + 3000 };
    if (state.gameId) await updateGameStatus(state.gameId, { powerup_state: powerups as unknown as Record<string, unknown> });
    setGameState((prev) => prev ? { ...prev, powerupState: powerups } : null);
  }, []);

  useEffect(() => {
    if (gameState?.gameStatus !== 'gameover') return;
    if (!gameState.powerupState || gameState.powerupState.circulated) return;
    void circulatePowerups();
  }, [gameState?.gameStatus, gameState?.powerupState, circulatePowerups]);

  const requestCardJoin = useCallback(async (roomCode: string, name?: string) => {
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!wallet) return false;
    const game = await getGameByRoomCode(roomCode);
    if (!game) { setError('Game not found'); return false; }
    if (!game.card_uid) return joinGame(roomCode, name);
    const seated = (await getPlayersForGame(game.id)).some((p) => p.wallet_address === wallet);
    if (seated) return joinGame(roomCode, name);
    try {
      await callGameAction({ action: 'request_card_join', gameId: game.id, wallet, name: name?.trim() || 'player' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not ask to join');
      return false;
    }
    return true;
  }, [joinGame]);

  const setSkipMode = useCallback(async (mode: 'chill' | 'degen') => {
    const state = gameStateRef.current;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!state?.gameId || wallet !== state.hostWallet || state.gameStatus !== 'waiting') return;
    await updateGameStatus(state.gameId, { skip_mode: mode });
    setGameState((prev) => prev ? { ...prev, skipMode: mode } : null);
  }, []);

  const setQuestionMode = useCallback(async (mode: QuestionMode) => {
    const state = gameStateRef.current;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!state?.gameId || wallet !== state.hostWallet || state.gameStatus !== 'waiting') return;
    await updateGameStatus(state.gameId, { question_mode: mode });
    setGameState((prev) => prev ? { ...prev, questionMode: mode } : null);
  }, []);

  const setRoomSpice = useCallback(async (spice: SpiceSetting) => {
    const state = gameStateRef.current;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!state?.gameId || wallet !== state.hostWallet || state.gameStatus !== 'waiting') return;
    const next = spice === 'spicy' ? 'spicy' : 'mild';
    await updateGameStatus(state.gameId, { spice: next });
    setGameState((prev) => prev ? { ...prev, spice: next } : null);
  }, []);

  const rematchGame = useCallback(async () => {
    const state = gameStateRef.current;
    if (!state?.gameId) return;
    roomGenRef.current += 1;
    let matchId: string | undefined;
    try {
      const reset = await callGameAction<{ matchId?: string }>({
        action: 'reset_match',
        gameId: state.gameId,
        sessionToken: readPlayerSession(state.gameId),
      });
      matchId = reset.matchId;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not reset the match');
      return;
    }
    if (!matchId) { setError('could not reset the match'); return; }
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (wallet) await bindPlayerSession(state.gameId, wallet);
    const players = await getPlayersForGame(state.gameId);
    setGameState((prev) => prev ? {
      ...prev,
      gameStatus: 'waiting',
      currentRound: 0,
      gamePhase: undefined,
      scores: {},
      votes: {},
      powerupState: null,
      potRaise: emptyRaise(),
      playerCredits: {},
      currentPlayerInHotSeat: null,
      matchId: String(matchId),
      scoredRounds: [],
      players: playerRowsToPlayers(players, prev.hostWallet ?? ''),
    } : null);
  }, []);

  const approveCardJoin = useCallback(async (wallet: string) => {
    const state = gameStateRef.current;
    if (!state?.gameId) return;
    const host = walletRef.current?.publicKey?.toBase58() ?? '';
    if (host !== state.hostWallet) return;
    const { SUPABASE_ANON_KEY, SUPABASE_FUNCTIONS_URL } = await import('../lib/config');
    if (SUPABASE_FUNCTIONS_URL) {
      const approved = await fetch(`${SUPABASE_FUNCTIONS_URL}/card-room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SUPABASE_ANON_KEY}`, apikey: SUPABASE_ANON_KEY, 'x-privy-token': (await accessToken()) ?? '' },
        body: JSON.stringify({ action: 'approve', wallet: host, guest: wallet, gameId: state.gameId }),
      });
      if (!approved.ok) {
        const payload = await approved.json().catch(() => null) as { error?: string } | null;
        setError(payload?.error || 'could not approve that join');
        return;
      }
    }
    await refreshPlayers();
  }, [refreshPlayers]);

  const boostQuestion = useCallback(async (questionId: string) => {
    const state = gameStateRef.current;
    if (!state) return;
    const wallet = walletRef.current?.publicKey?.toBase58() ?? '';
    if (!wallet) return;
    if (state.gamePhase !== 'voting-question') return;
    if (remainingSeconds(state.phaseDeadlineAt, 0) <= 0) return;
    if ((state.questionVotes ?? {})[wallet] !== questionId) return;
    if (!(state.submittedQuestions ?? []).some((q) => q.id === questionId)) return;
    const spent = applyHighlightSpend(state.playerCredits, wallet);
    if (!spent.ok) {
      setError('Need 10 tokens to highlight a question');
      return;
    }
    const questions = (state.submittedQuestions ?? []).map((q) => q.id === questionId ? { ...q, votes: q.votes + 1 } : q);
    const gid = state.gameId;
    if (gid) {
      await callGameAction({
        action: 'spend_highlight',
        gameId: gid,
        sessionToken: readPlayerSession(gid),
      });
      try {
        await callGameAction({
          action: 'highlight_question',
          gameId: gid,
          sessionToken: readPlayerSession(gid),
          questionId,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'could not highlight the question');
        return;
      }
    }
    setGameState((prev) => prev ? { ...prev, playerCredits: spent.credits, submittedQuestions: questions } : null);
  }, []);

  return (
    <GameContext.Provider
      value={{
        gameState,
        loading,
        error,
        refreshError,
        predictions,
        predictionPot: predictions.reduce((s, p) => s + p.amount_lamports, 0),
        createGame,
        joinGame,
        startGame,
        castVote,
        submitQuestion,
        voteForQuestion,
        advanceHotTakePhase,
        selectWinner,
        distributeWinnings,
        distributePredictions,
        forceAdvanceRound,
        hostPickQuestion,
        voteForQuestionOption,
        raisePot,
        offerAnswer,
        takeOffer,
        declineOffer,
        playPowerup,
        circulatePowerups,
        requestCardJoin,
        approveCardJoin,
        setSkipMode,
        setQuestionMode,
        setRoomSpice,
        rematchGame,
        sendQuestionsToVote,
        endGameNow,
        storytellerChoose,
        storytellerAdvance,
        castLiarVote,
        liarAdvance,
        skipQuestion,
        bidOnQuestion,
        castStakeVote,
        readyUp,
        leaveGame,
        requestLeave,
        leaveRequests,
        approveLeave,
        refreshPlayers,
        pollGameState,
        resetGame,
        simulateAutoPlay,
        setWalletAdapter,
        placePrediction,
        createTestGame,
        testAutoVote,
        playDigDeeper,
        endGrilling,
        lockVotes,
        boostQuestion,
      }}
    >
      {children}
    </GameContext.Provider>
  );
};

export const useGame = () => {
  const context = useContext(GameContext);
  if (context === undefined) {
    throw new Error('useGame must be used within a GameProvider');
  }
  return context;
};
