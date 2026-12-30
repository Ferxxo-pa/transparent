import React, { useState } from 'react';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { afterpartyHeadline, afterpartyLine, buildAfterparty } from '../lib/afterparty';
import { readPlayerSession } from '../lib/supabase';
import { callGameAction } from '../lib/gameAction';

export const AfterpartyCard: React.FC<{ onRematch: () => void }> = ({ onRematch }) => {
  const { gameState } = useGame();
  const { publicKey } = usePrivyWallet();
  const wallet = publicKey?.toBase58() ?? '';
  const [consented, setConsented] = useState<string[]>([]);
  if (!gameState) return null;
  const recap = buildAfterparty(gameState, consented);
  const line = afterpartyLine(recap);

  const share = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0b0b0d';
    ctx.fillRect(0, 0, 1080, 1920);
    ctx.fillStyle = '#c6ff3c';
    ctx.font = '700 72px Geist, sans-serif';
    ctx.fillText(afterpartyHeadline(recap), 80, 280);
    ctx.fillStyle = '#fff';
    ctx.font = '500 40px Geist, sans-serif';
    ctx.fillText(recap.night, 80, 380);
    ctx.fillText(`${recap.players} players · ${recap.rounds} rounds · ${recap.reversals} reversals`, 80, 460);
    ctx.fillText(`Biggest pot ${recap.biggestPot} · Successful bluffs ${recap.bluffs}`, 80, 530);
    ctx.fillText(`Cards passed ${recap.cardsPassed}`, 80, 600);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    const file = new File([blob], 'afterparty.png', { type: 'image/png' });
    if (navigator.share && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text: line });
    else if (navigator.share) await navigator.share({ text: line });
    else await navigator.clipboard?.writeText(line);
  };

  return (
    <div className="glass-flat" style={{ padding: 16, borderRadius: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="display" style={{ fontSize: 28, margin: 0 }}>{afterpartyHeadline(recap)}</p>
      <p className="mono" style={{ fontSize: 13 }}>{recap.night}</p>
      <p style={{ fontSize: 15, lineHeight: 1.45 }}>{recap.players} players · {recap.rounds} rounds · {recap.reversals} reversals</p>
      <p style={{ fontSize: 15, lineHeight: 1.45 }}>Biggest pot {recap.biggestPot} · Successful bluffs {recap.bluffs} · Cards passed {recap.cardsPassed}</p>
      <label className="mono" style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
        <input
          type="checkbox"
          checked={consented.includes(wallet)}
          onChange={(e) => {
            const show = e.target.checked;
            if (!gameState.gameId || !gameState.matchId) return;
            void callGameAction({
              action: 'name_consent',
              gameId: gameState.gameId,
              wallet,
              sessionToken: readPlayerSession(gameState.gameId),
              matchId: gameState.matchId,
              showName: show,
            }).then(() => setConsented(show ? [wallet] : [])).catch(() => undefined);
          }}
        />
        show my name
      </label>
      <button type="button" className="btn btn-degen" style={{ height: 56 }} onClick={onRematch}>Play again</button>
      <button type="button" className="btn btn-ghost" style={{ height: 48 }} onClick={() => { void share(); }}>Share recap</button>
    </div>
  );
};
