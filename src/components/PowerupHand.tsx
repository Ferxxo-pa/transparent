import React, { useState } from 'react';
import { Buffer } from 'buffer';
import { Transaction, TransactionInstruction, PublicKey } from '@solana/web3.js';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { cardPlayLine, type PowerupCard, type PowerupKind } from '../lib/week1';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export const PowerupHand: React.FC = () => {
  const { gameState, playPowerup } = useGame();
  const { publicKey, playAndPass } = usePrivyWallet();
  const [picked, setPicked] = useState<PowerupCard | null>(null);
  const wallet = publicKey?.toBase58() ?? '';
  if (!gameState || !wallet) return null;
  const hand = (gameState.powerupState?.hands?.[wallet] ?? []) as PowerupCard[];
  const archive = (gameState.powerupState?.archive?.[wallet] ?? []) as PowerupCard[];
  if (!hand.length && !archive.length) return null;

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {hand.map((card) => (
        <button
          key={card.id}
          type="button"
          className="btn btn-ghost"
          onClick={() => setPicked(card)}
        >
          {card.kind === 'double' ? 'double it' : card.kind === 'crack' ? 'crack the glass' : 'reverse'}
        </button>
      ))}
      {archive.map((card) => (
        <p key={`a-${card.id}`} className="mono" style={{ fontSize: 11, color: 'rgba(255,255,255,0.38)' }}>
          archive · {cardPlayLine(card).split(' · ')[0]}
        </p>
      ))}
      {picked && (
        <div className="glass-flat" style={{ padding: 14, borderRadius: 16 }}>
          <p style={{ fontSize: 14, lineHeight: 1.45, color: '#fff' }}>{cardPlayLine(picked)}</p>
          <button
            type="button"
            className="btn btn-degen"
            style={{ width: '100%', marginTop: 12 }}
            onClick={() => {
              const kind = picked.kind as PowerupKind;
              const card = picked;
              setPicked(null);
              void (async () => {
                const round = gameState.currentRound ?? 0;
                const receipt = `${gameState.gameId ?? 'local'}:${card.id}:${wallet}:${round}`;
                if (!playAndPass) return;
                const tx = new Transaction().add(new TransactionInstruction({
                  keys: [],
                  programId: MEMO,
                  data: Buffer.from(`play:${receipt}`),
                }));
                await playAndPass(tx, receipt);
                await playPowerup(kind);
              })();
            }}
          >
            play & pass
          </button>
        </div>
      )}
    </div>
  );
};
