import React, { useState } from 'react';
import { Transaction } from '@solana/web3.js';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { cardPlayable, reverseTarget, type PowerupCard, type PowerupKind } from '../lib/week1';
import { supabase } from '../lib/supabase';
import { POWERUP_CHAIN_ENABLED, SUPABASE_FUNCTIONS_URL } from '../lib/config';
import { readAuthorization } from '../lib/powerupAuth';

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
  const { publicKey, playAndPass } = usePrivyWallet();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<PowerupCard | null>(null);
  const wallet = publicKey?.toBase58() ?? '';
  if (!gameState || !wallet) return null;
  const hand = ((gameState.powerupState?.hands?.[wallet] ?? []) as PowerupCard[]).filter((card) => cardPlayable({
    kind: card.kind,
    phase: gameState.gamePhase ?? '',
    bounty: gameState.potRaise?.bounty ?? 0,
  }));
  const targetId = reverseTarget({
    hotSeat: gameState.currentPlayerInHotSeat ?? '',
    author: gameState.winningQuestionAuthor,
    players: gameState.players,
  });
  const targetName = gameState.players.find((p) => p.id === targetId)?.name ?? null;

  const play = async (card: PowerupCard) => {
    const round = gameState.currentRound ?? 0;
    const receipt = `${gameState.gameId ?? 'local'}:${card.id}:${wallet}:${round}`;
    if (!playAndPass) return;
    if (!cardPlayable({ kind: card.kind, phase: gameState.gamePhase ?? '', bounty: gameState.potRaise?.bounty ?? 0 })) return;
    if (card.kind === 'reverse' && !targetId) return;
    if (gameState.gameId) {
      const { data: prior } = await supabase.from('powerup_receipts').select('id').eq('id', receipt).maybeSingle();
      if (prior) {
        await playPowerup(card.kind);
        return;
      }
    }
    const prepared = await fetch(`${SUPABASE_FUNCTIONS_URL}/powerup-escrow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'prepare', receiptId: receipt, gameId: gameState.gameId, cardId: card.id, wallet, round }),
    }).then((res) => res.json()).catch(() => null) as { chainRequired?: boolean; transaction?: string; asset?: string } | null;
    let txSig: string | undefined;
    if (POWERUP_CHAIN_ENABLED || prepared?.chainRequired) {
      if (!prepared?.transaction || !prepared.asset) return;
      const tx = readAuthorization(prepared.transaction, prepared.asset);
      txSig = await playAndPass(tx, receipt);
      const confirmed = await fetch(`${SUPABASE_FUNCTIONS_URL}/powerup-escrow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm', receiptId: receipt, gameId: gameState.gameId, cardId: card.id, wallet, round, txSig }),
      });
      if (!confirmed.ok) return;
    } else {
      await playAndPass(new Transaction(), receipt);
    }
    await playPowerup(card.kind);
  };

  return (
    <>
      <button type="button" className="btn btn-ghost" style={{ height: 48 }} onClick={() => setOpen(true)}>
        cards · {hand.length}
      </button>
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
                    void play(card);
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
};
