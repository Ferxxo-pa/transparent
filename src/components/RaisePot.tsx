import React from 'react';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { COUNTER_COST, SKIP_COST, coinsOf } from '../lib/week1';
import { CoinMark } from './CoinMark';

/** Coin raise: hot seat can pay to skip, others can counter, hot seat can take or decline. */
export const RaisePot: React.FC = () => {
  const { gameState, offerAnswer, takeOffer, declineOffer, skipQuestion } = useGame();
  const { publicKey } = usePrivyWallet();
  const myWallet = publicKey?.toBase58() ?? '';
  if (!gameState || gameState.gamePhase !== 'answering') return null;
  if ((gameState.buyInAmount ?? 0) > 0) return null;

  const chill = gameState.skipMode === 'chill';
  const hotSeat = gameState.currentPlayerInHotSeat === myWallet;
  const raise = gameState.potRaise;
  const bounty = chill ? 0 : (raise?.bounty ?? 0);
  const coins = coinsOf(gameState.playerCredits, myWallet);
  const skipCost = chill ? 0 : (bounty > 0 ? bounty : SKIP_COST);

  return (
    <div className="glass-flat" style={{ width: '100%', padding: 14, borderRadius: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p className="mono" style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', display: 'flex', alignItems: 'center', gap: 6 }}>
        <CoinMark size={16} />
        {bounty > 0 ? `${bounty} tokens on the table` : 'tokens'}
      </p>
      {hotSeat ? (
        <>
          {bounty > 0 && (
            <>
              <button type="button" className="btn btn-degen" onClick={() => { void takeOffer(); }}>
                answer and take {bounty}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => { void declineOffer(); }}>
                decline
              </button>
            </>
          )}
          <button type="button" className="btn btn-ghost" disabled={skipCost > 0 && coins < skipCost} onClick={() => { void skipQuestion(); }}>
            {skipCost > 0 ? `skip · ${skipCost}` : 'skip'}
          </button>
        </>
      ) : chill ? null : (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={coins < COUNTER_COST || (raise?.raises ?? 0) >= 3}
          onClick={() => { void offerAnswer(COUNTER_COST); }}
        >
          I'll give you {COUNTER_COST} tokens to answer
        </button>
      )}
    </div>
  );
};
