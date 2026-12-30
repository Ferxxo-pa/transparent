import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Buffer } from 'buffer';
import { Transaction, TransactionInstruction, PublicKey } from '@solana/web3.js';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { afterpartyLine, buildAfterparty } from '../lib/afterparty';
import { supabase } from '../lib/supabase';
import { SUPABASE_ANON_KEY, SUPABASE_FUNCTIONS_URL } from '../lib/config';

const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export const AfterpartyCard: React.FC = () => {
  const { gameState } = useGame();
  const { playAndPass, publicKey } = usePrivyWallet();
  const [showNames, setShowNames] = useState(false);
  const [minted, setMinted] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!gameState) return null;
  const recap = buildAfterparty(gameState, showNames);
  const line = afterpartyLine(recap);

  const mint = async () => {
    setError(null);
    try {
      if (!playAndPass || !publicKey) throw new Error('sign in to mint the recap');
      const receipt = `afterparty:${gameState.gameId ?? gameState.roomCode}:${publicKey.toBase58()}`;
      const tx = new Transaction().add(new TransactionInstruction({
        keys: [],
        programId: MEMO,
        data: Buffer.from(receipt),
      }));
      const sig = await playAndPass(tx, receipt);
      if (SUPABASE_FUNCTIONS_URL) {
        await fetch(`${SUPABASE_FUNCTIONS_URL}/powerup-chain`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            apikey: SUPABASE_ANON_KEY,
          },
          body: JSON.stringify({
            action: 'recap',
            owner: publicKey.toBase58(),
            name: line.slice(0, 32),
          }),
        });
      }
      if (gameState.gameId) {
        for (const play of gameState.powerupState?.plays ?? []) {
          await supabase.from('powerup_history').insert({
            card_id: play.cardId,
            game_id: gameState.gameId,
            event: 'afterparty',
            tx_sig: sig,
          });
        }
      }
      setMinted(sig);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not mint the recap');
    }
  };

  return (
    <div className="glass-flat" style={{ padding: 16, borderRadius: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="mono" style={{ fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-faint)' }}>afterparty</p>
      <p style={{ fontSize: 15, lineHeight: 1.45, color: '#fff' }}>{line}</p>
      <p className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>private answers stay hidden.</p>
      <label className="mono" style={{ fontSize: 12, color: 'rgba(255,255,255,0.72)', display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} />
        show names
      </label>
      <button type="button" className="btn btn-ghost" onClick={() => { void mint(); }}>
        {minted ? 'recap minted' : 'mint recap'}
      </button>
      {error && <p role="alert" style={{ color: 'var(--coral)', fontSize: 12 }}>{error}</p>}
      <Link to="/" className="btn btn-degen" style={{ textAlign: 'center', textDecoration: 'none' }}>host the next game</Link>
    </div>
  );
};
