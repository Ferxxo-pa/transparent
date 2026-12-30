import React, { useState } from 'react';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { canPlayPowerup, cardPlayable, reverseTarget, type PowerupCard, type PowerupKind } from '../lib/week1';
import { SUPABASE_ANON_KEY, SUPABASE_FUNCTIONS_URL } from '../lib/config';
import { assertEscrowTransfer } from '../lib/coreEscrow';

const AURA: Record<PowerupKind, string> = {
  reverse: 'rgba(255, 92, 140, 0.55)',
  double: 'rgba(255, 206, 69, 0.55)',
  crack: 'rgba(77, 168, 255, 0.55)',
};

function confirmCopy(card: PowerupCard, targetName: string | null): string {
  if (card.kind === 'reverse') return `${targetName ?? 'Someone'} answers instead.`;
  if (card.kind === 'double') return 'The pot grows by 20.';
  return 'A harder follow-up, and more time.';
}

export const PowerupHand: React.FC = () => {
  const { gameState, playPowerup } = useGame();
  const { publicKey, playAndPass, getAccessToken, signMessage } = usePrivyWallet();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<PowerupCard | null>(null);
  const [playError, setPlayError] = useState<string | null>(null);
  const wallet = publicKey?.toBase58() ?? '';
  if (!gameState || !wallet) return null;
  const roster = gameState.powerupState?.roster?.length ?? gameState.players.length;
  const hand = ((gameState.powerupState?.hands?.[wallet] ?? []) as PowerupCard[]).filter((card) => cardPlayable({
    kind: card.kind,
    phase: gameState.gamePhase ?? '',
    bounty: gameState.potRaise?.bounty ?? 0,
    roster,
  }));
  const targetId = reverseTarget({
    hotSeat: gameState.currentPlayerInHotSeat ?? '',
    author: gameState.winningQuestionAuthor,
    players: gameState.players,
  });
  const targetName = gameState.players.find((p) => p.id === targetId)?.name ?? null;

  const rotateAttempt = (cardId: string, round: number) => {
    const attemptKey = `transparent_play_attempt:${gameState.gameId ?? 'local'}:${gameState.matchId ?? ''}:${cardId}:${wallet}:${round}`;
    sessionStorage.removeItem(attemptKey);
  };

  const play = async (card: PowerupCard) => {
    const round = gameState.currentRound ?? 0;
    const attemptKey = `transparent_play_attempt:${gameState.gameId ?? 'local'}:${gameState.matchId ?? ''}:${card.id}:${wallet}:${round}`;
    let receipt = sessionStorage.getItem(attemptKey) || `${gameState.gameId ?? 'local'}:${gameState.matchId ?? ''}:${card.id}:${wallet}:${round}:${crypto.randomUUID()}`;
    sessionStorage.setItem(attemptKey, receipt);
    if (!playAndPass) { setPlayError('wallet is not ready'); return; }
    const plays = gameState.powerupState?.plays ?? [];
    if (!canPlayPowerup({ plays, wallet, round })) { setPlayError('one card a round, two a game'); return; }
    if (!cardPlayable({ kind: card.kind, phase: gameState.gamePhase ?? '', bounty: gameState.potRaise?.bounty ?? 0, roster })) return;
    if (card.kind === 'reverse' && !targetId) return;
    const token = await getAccessToken();
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${SUPABASE_ANON_KEY}`, apikey: SUPABASE_ANON_KEY, 'x-privy-token': token ?? '' };
    const walletMessage = `transparent-wallet:${wallet}`;
    let proof: { walletMessage?: string; walletSignature?: string } = {};
    const prove = async () => {
      if (proof.walletSignature) return proof;
      const signed = signMessage ? await signMessage(new TextEncoder().encode(walletMessage)) : null;
      proof = { walletMessage, walletSignature: signed ? btoa(String.fromCharCode(...signed)) : '' };
      return proof;
    };
    const callEscrow = async (payload: Record<string, unknown>) => {
      let res = await fetch(`${SUPABASE_FUNCTIONS_URL}/powerup-escrow`, { method: 'POST', headers, body: JSON.stringify({ ...payload, ...proof }) });
      if (res.status === 401) {
        await prove();
        res = await fetch(`${SUPABASE_FUNCTIONS_URL}/powerup-escrow`, { method: 'POST', headers, body: JSON.stringify({ ...payload, ...proof }) });
      }
      return res;
    };
    const pendingRes = await callEscrow({ action: 'pending', gameId: gameState.gameId, wallet, cardId: card.id, round });
    const pendingBody = await pendingRes.json().catch(() => null) as { receipt?: { id?: string; game_id?: string; match_id?: string; pending_sig?: string; signed_tx?: string; player_sig?: string; card_id?: string; round?: number; intent_kind?: string; deposit_state?: string } } | null;
    const pendingReceipt = pendingBody?.receipt;
    if (pendingReceipt?.id && (pendingReceipt.card_id !== card.id || pendingReceipt.round !== round || (pendingReceipt.game_id && pendingReceipt.game_id !== gameState.gameId) || (pendingReceipt.match_id && gameState.matchId && pendingReceipt.match_id !== gameState.matchId))) {
      rotateAttempt(card.id, round);
      setPlayError('that deposit belongs to another game');
      return;
    }
    if (pendingReceipt?.id && !pendingReceipt.pending_sig && !pendingReceipt.signed_tx) {
      const cancelled = await callEscrow({ action: 'cancel', receiptId: pendingReceipt.id, gameId: gameState.gameId, wallet });
      if (!cancelled.ok) {
        const cancelledBody = await cancelled.json().catch(() => null) as { error?: string } | null;
        rotateAttempt(card.id, round);
        setPlayError(cancelledBody?.error || 'could not cancel the unsigned deposit');
        return;
      }
      rotateAttempt(card.id, round);
      receipt = `${gameState.gameId ?? 'local'}:${gameState.matchId ?? ''}:${card.id}:${wallet}:${round}:${crypto.randomUUID()}`;
      sessionStorage.setItem(attemptKey, receipt);
    } else if (pendingReceipt?.id) {
      let resumeSig = pendingReceipt.pending_sig ?? '';
      if (!resumeSig && pendingReceipt.signed_tx) {
        const broadcast = await callEscrow({
          action: 'broadcast',
          receiptId: pendingReceipt.id,
          gameId: gameState.gameId,
          cardId: pendingReceipt.card_id,
          wallet,
          round: pendingReceipt.round,
          txSig: pendingReceipt.player_sig,
          signedTransaction: pendingReceipt.signed_tx,
        });
        const broadcastBody = await broadcast.json().catch(() => null) as { error?: string; signature?: string } | null;
        if (!broadcast.ok || !broadcastBody?.signature) {
          setPlayError(broadcastBody?.error || 'the deposit is still confirming');
          return;
        }
        resumeSig = broadcastBody.signature;
      }
      const resumed = await callEscrow({
        action: 'confirm',
        receiptId: pendingReceipt.id,
        gameId: gameState.gameId,
        cardId: pendingReceipt.card_id,
        wallet,
        round: pendingReceipt.round,
        kind: pendingReceipt.intent_kind,
        txSig: resumeSig,
      });
      const resumedBody = await resumed.json().catch(() => null) as { result?: { powerup_state?: import('../types/game').GameState['powerupState']; hot_seat?: string | null; pot_raise?: import('../types/game').GameState['potRaise']; dig_deeper?: import('../types/game').GameState['digDeeper']; phase_deadline_at?: string | null }; reconciled?: boolean; error?: string } | null;
      if (!resumed.ok) {
        if (/already closed|another match|does not match/i.test(resumedBody?.error ?? '')) rotateAttempt(card.id, round);
        setPlayError(resumedBody?.error || 'the deposit is still confirming');
        return;
      }
      if (resumedBody?.reconciled) {
        rotateAttempt(card.id, round);
        setPlayError('the round ended before this deposit could play');
        return;
      }
      await playPowerup(pendingReceipt.card_id ?? card.id, resumedBody?.result ?? undefined);
      sessionStorage.removeItem(attemptKey);
      return;
    }
    const preparedRes = await callEscrow({ action: 'prepare', receiptId: receipt, gameId: gameState.gameId, cardId: card.id, wallet, round });
    const prepared = await preparedRes.json().catch(() => null) as { transaction?: string; asset?: string; owner?: string; escrow?: string; error?: string } | null;
    if (!preparedRes.ok || !prepared?.transaction || !prepared.asset || !prepared.escrow) {
      setPlayError(prepared?.error || 'could not prepare the card');
      return;
    }
    const tx = assertEscrowTransfer(prepared.transaction, { asset: prepared.asset, owner: wallet, escrow: prepared.escrow, sponsor: prepared.escrow });
    let txSig = '';
    try {
      txSig = await playAndPass(tx, receipt, async (signature, signedTransaction) => {
        const recorded = await callEscrow({ action: 'record', receiptId: receipt, gameId: gameState.gameId, cardId: card.id, wallet, round, txSig: signature, transaction: signedTransaction });
        if (!recorded.ok) {
          const recordedBody = await recorded.json().catch(() => null) as { error?: string } | null;
          throw new Error(recordedBody?.error || 'the deposit is still confirming');
        }
        const broadcast = await callEscrow({ action: 'broadcast', receiptId: receipt, gameId: gameState.gameId, cardId: card.id, wallet, round, txSig: signature, signedTransaction });
        const broadcastBody = await broadcast.json().catch(() => null) as { error?: string; signature?: string } | null;
        if (!broadcast.ok || !broadcastBody?.signature) {
          throw new Error(broadcastBody?.error || 'the deposit is still confirming');
        }
        return broadcastBody.signature;
      });
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : 'the deposit is still confirming');
      return;
    }
    const accepted = await callEscrow({
      action: 'accept',
      receiptId: receipt,
      gameId: gameState.gameId,
      cardId: card.id,
      wallet,
      round,
      txSig,
      transaction: prepared.transaction,
    });
    const payload = await accepted.json().catch(() => null) as { result?: { powerup_state?: import('../types/game').GameState['powerupState']; hot_seat?: string | null; phase_deadline_at?: string | null }; reconciled?: boolean; error?: string } | null;
    if (!accepted.ok) {
      if (/expired|failed|closed|returned/i.test(payload?.error ?? '')) rotateAttempt(card.id, round);
      setPlayError(payload?.error || 'the card did not play');
      return;
    }
    if (payload?.reconciled) {
      rotateAttempt(card.id, round);
      setPlayError('the round ended before this deposit could play');
      return;
    }
    await playPowerup(card.id, payload?.result);
    sessionStorage.removeItem(attemptKey);
  };

  return (
    <>
      {playError && <p className="mono" role="alert">{playError}</p>}
      {hand.length > 0 && (
      <button type="button" className="btn btn-ghost" style={{ height: 48 }} onClick={() => setOpen(true)}>
        cards · {hand.length}
      </button>
      )}
      {open && (
        <div className="card-sheet-scrim" onClick={() => { setOpen(false); setPicked(null); }}>
          <div className="card-sheet" onClick={(e) => e.stopPropagation()}>
            {!picked ? (
              <div className="card-row">
                {hand.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    className="card-face"
                    style={{ boxShadow: `0 0 28px ${AURA[card.kind]}` }}
                    onClick={() => setPicked(card)}
                  >
                    <span className="card-serial">#{card.serial}</span>
                    <span className="display card-title">{card.kind === 'double' ? 'Double It' : card.kind === 'crack' ? 'Crack' : 'Reverse'}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div>
                <p className="display" style={{ fontSize: 28, margin: 0 }}>
                  {(picked.kind === 'double' ? 'DOUBLE IT' : picked.kind === 'crack' ? 'CRACK THE GLASS' : 'REVERSE')} #{picked.serial}
                </p>
                <p style={{ marginTop: 10 }}>{confirmCopy(picked, targetName)}</p>
                <p style={{ marginTop: 8, color: 'rgba(255,255,255,0.62)' }}>This card passes to someone else after the game.</p>
                <button
                  type="button"
                  className="btn btn-degen"
                  style={{ width: '100%', height: 56, marginTop: 16 }}
                  onClick={() => {
                    const card = picked;
                    setPicked(null);
                    setOpen(false);
                    void play(card).catch((err) => {
                      setPlayError(err instanceof Error ? err.message : 'the card did not play');
                    });
                  }}
                >
                  play & pass
                </button>
                <button type="button" className="btn btn-ghost" style={{ width: '100%', height: 48, marginTop: 10 }} onClick={() => setPicked(null)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
