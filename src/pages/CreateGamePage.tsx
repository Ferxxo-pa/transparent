import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { useSolPrice } from '../hooks/useSolPrice';
import { useSearchParams } from 'react-router-dom';
import { QuestionMode, PayoutMode, ClassicSubMode } from '../types/game';
import { Blobs, BackButton, SolMark, WalletChip, parseAmt, usdEstimate } from '../components';
import { isDevMode } from '../lib/ui';
import { solStakesAllowed } from '../lib/config';
import { hasAgeConfirmation } from '../components/AgeGate';
import type { SpiceSetting } from '../lib/spice';

/* ── Mode definitions ────────────────────────────────────── */

const MODE_COLOR: Record<string, string> = { classic: 'var(--acid)', exposer: 'var(--pink)', storyteller: 'var(--tangerine)', 'free-for-all': 'var(--azure)' };

const MODES: { id: QuestionMode; label: string; free: string; staked: string }[] = [
  { id: 'classic',      label: 'classic',      free: "answer the question. the room decides if it's real.", staked: 'answer or dodge. dodging costs you from the pot.' },
  { id: 'exposer',      label: 'exposer',      free: 'your friends write the questions. the room picks one.', staked: 'your friends write the questions. they bid to force them.' },
  { id: 'storyteller',  label: 'storyteller',  free: 'tell your best story. real or not. the room decides.', staked: 'tell your best story. real or not. the room decides.' },
  { id: 'free-for-all', label: 'free for all', free: 'all modes mixed, round by round.', staked: 'all modes mixed, round by round.' },
];

/* ── Presets ─────────────────────────────────────────────── */

const BUY_IN_PRESETS = ['0', '0.05', '0.1', '0.25', '0.5'];
const ROUND_PRESETS = [3, 5, 7, 10];

/* ── CreateGamePage ──────────────────────────────────────── */

export const CreateGamePage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const cardSerial = searchParams.get('serial') ?? '';
  const fromCard = Boolean(searchParams.get('card'));
  const stakesOn = solStakesAllowed();
  const { createGame, createTestGame, loading, error } = useGame();
  const { connected, login } = usePrivyWallet();
  const solPrice = useSolPrice();

  const [mode, setMode]               = useState<QuestionMode>('classic');
  const [classicSub, setClassicSub]   = useState<ClassicSubMode>('all-or-nothing');
  const [spice, setSpice]             = useState<SpiceSetting>('mild');
  const [buyInRaw, setBuyInRaw]        = useState('0');
  const [activePreset, setActivePreset] = useState('0');
  const [rounds, setRounds]            = useState(0);
  const [roundsMode, setRoundsMode]    = useState<'auto' | 'auto2' | 'fixed'>('auto');
  const [hostPlays, setHostPlays]      = useState(true);
  const [playForSol, setPlayForSol]   = useState(false);
  const isDev = isDevMode();

  const buyInNum = parseAmt(buyInRaw);
  const usdEst = usdEstimate(buyInNum, 'sol', solPrice);
  const customValue = activePreset !== buyInRaw ? buyInRaw : '';
  const staked = stakesOn && playForSol && buyInNum > 0;

  const handleCreate = async () => {
    // If not connected, trigger wallet connection first
    if (!connected) {
      login();
      return;
    }

    const ok = await createGame(
      staked ? buyInNum : 0,
      fromCard && cardSerial ? `Card ${cardSerial}` : 'Game Room',
      mode,
      undefined,
      undefined,
      'split-pot' as PayoutMode,
      roundsMode === 'auto' ? 0 : roundsMode === 'auto2' ? -2 : rounds,
      mode === 'classic' ? (staked ? classicSub : 'all-or-nothing') : undefined,
      spice,
      hostPlays,
    );
    if (ok) navigate('/waiting');
  };

  const label: React.CSSProperties = { fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.55)', margin: '32px 0 8px' };
  const seg = (active: boolean): React.CSSProperties => ({
    flex: 1, height: 44, borderRadius: 22, cursor: 'pointer', fontFamily: 'inherit', fontSize: 15, fontWeight: 700,
    border: 'none', background: active ? 'var(--acid)' : 'rgba(255,255,255,0.06)', color: active ? '#0A0A0A' : 'rgba(255,255,255,0.75)',
  });

  return (
    <div style={{ width: '100%', minHeight: '100dvh', position: 'relative' }}>
      <Blobs palette="create" />
      <div className="page page--form scroll-no-bar" style={{ position: 'relative', zIndex: 1, overflowY: 'auto', padding: '0 24px 140px' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexShrink: 0, paddingTop: 16 }}>
          <BackButton onClick={() => navigate('/')} />
          {staked && <WalletChip />}
        </div>

        <h2 className="display" style={{ fontSize: 28, lineHeight: '32px', marginTop: 24, width: '100%', color: '#fff' }}>
          set the <span className="italic-serif" style={{ fontWeight: 400, color: 'var(--pink)' }}>vibe.</span>
        </h2>
        {fromCard && (
          <p className="mono" style={{ fontSize: 13, color: 'var(--acid)', marginTop: 8 }}>
            host card {cardSerial || 'ready'} · free play room
          </p>
        )}

        {/* Mode */}
        <p className="mono" style={label}>mode</p>
        <div role="radiogroup" aria-label="mode" style={{ width: '100%', display: 'flex', flexDirection: 'column' }}>
          {MODES.map(m => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                role="radio"
                aria-checked={active}
                onClick={() => setMode(m.id)}
                style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '12px 0', background: 'none', border: 'none', borderBottom: '1px solid rgba(255,255,255,0.08)', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', width: '100%' }}
              >
                <span style={{ width: 8, height: 8, borderRadius: 4, marginTop: 7, flexShrink: 0, background: active ? MODE_COLOR[m.id] : 'rgba(255,255,255,0.15)' }} />
                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 16, fontWeight: 700, color: active ? MODE_COLOR[m.id] : 'rgba(255,255,255,0.75)' }}>{m.label}</span>
                  <span style={{ fontSize: 14, color: 'rgba(255,255,255,0.55)' }}>{staked ? m.staked : m.free}</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Host role */}
        <p className="mono" style={label}>host</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
          <button type="button" onClick={() => setHostPlays(true)} style={seg(hostPlays)}>host plays too</button>
          <button type="button" onClick={() => setHostPlays(false)} style={seg(!hostPlays)}>screen-only host (tv mode)</button>
        </div>

        {/* Rounds */}
        <p className="mono" style={label}>rounds</p>
        <div style={{ display: 'flex', gap: 8, width: '100%', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => setRoundsMode('auto')} style={{ ...seg(roundsMode === 'auto'), minWidth: 88 }}>auto</button>
          <button type="button" onClick={() => setRoundsMode('auto2')} style={{ ...seg(roundsMode === 'auto2'), minWidth: 88 }}>2x</button>
          {ROUND_PRESETS.map(n => (
            <button key={n} onClick={() => { setRoundsMode('fixed'); setRounds(n); }} style={seg(roundsMode === 'fixed' && rounds === n)}>{n}</button>
          ))}
        </div>
        <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', marginTop: 8 }}>
          {roundsMode === 'auto' ? 'auto: everyone sits the hot seat once.' : roundsMode === 'auto2' ? 'auto 2x: everyone sits twice.' : `${rounds} rounds.`}
        </p>

        {/* Spice */}
        <p className="mono" style={label}>spice</p>
        <div style={{ display: 'flex', gap: 8, width: '100%' }}>
          {(['mild', 'spicy'] as SpiceSetting[]).map((level) => {
            const locked = level === 'spicy' && !hasAgeConfirmation();
            return (
              <button key={level} type="button" disabled={locked} onClick={() => setSpice(level)} style={{ ...seg(spice === level), cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? 0.4 : 1 }}>
                {level === 'mild' ? 'mild' : '18+'}
              </button>
            );
          })}
        </div>

        {/* Stakes — only when the devnet stakes flag is on */}
        {stakesOn && (
          <>
            <p className="mono" style={label}>stakes</p>
            <button
              role="switch"
              aria-checked={playForSol}
              onClick={() => setPlayForSol(v => !v)}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'none', border: 'none', padding: '8px 0', cursor: 'pointer', fontFamily: 'inherit' }}
            >
              <span style={{ fontSize: 16, color: '#fff' }}>play for SOL</span>
              <span style={{ width: 44, height: 26, borderRadius: 13, background: playForSol ? 'var(--acid)' : 'rgba(255,255,255,0.15)', position: 'relative', transition: 'background 0.2s' }}>
                <span style={{ position: 'absolute', top: 3, left: playForSol ? 21 : 3, width: 20, height: 20, borderRadius: 10, background: playForSol ? '#0A0A0A' : '#fff', transition: 'left 0.2s' }} />
              </span>
            </button>
            {playForSol && (
              <>
                <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', margin: '0 0 12px' }}>devnet · test SOL only</p>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', width: '100%' }}>
                  {BUY_IN_PRESETS.filter(p => p !== '0').map(p => (
                    <button key={p} onClick={() => { setBuyInRaw(p); setActivePreset(p); }} style={{ ...seg(activePreset === p && buyInRaw === p), fontSize: 13 }}>{p}</button>
                  ))}
                  <input
                    type="text" inputMode="decimal" value={customValue}
                    onChange={e => { setBuyInRaw(e.target.value); setActivePreset(''); }}
                    placeholder="custom" aria-label="custom buy-in"
                    style={{ flex: 1, height: 44, borderRadius: 22, border: 'none', background: 'rgba(255,255,255,0.06)', color: '#fff', textAlign: 'center', fontSize: 13, outline: 'none', fontFamily: 'inherit', minWidth: 0 }}
                  />
                </div>
                {buyInNum > 0 && (
                  <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', marginTop: 8 }}>
                    {buyInRaw} SOL each{usdEst ? ` · ${usdEst}` : ''}
                  </p>
                )}
                {mode === 'classic' && (
                  <>
                    <p className="mono" style={label}>skip rule</p>
                    <div style={{ display: 'flex', gap: 8, width: '100%' }}>
                      <button onClick={() => setClassicSub('all-or-nothing')} style={{ ...seg(classicSub === 'all-or-nothing'), fontSize: 14 }}>all or nothing</button>
                      <button onClick={() => setClassicSub('chip-away')} style={{ ...seg(classicSub === 'chip-away'), fontSize: 14 }}>chip away</button>
                    </div>
                    <p className="mono" style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)', marginTop: 8 }}>
                      {classicSub === 'all-or-nothing' ? 'skipping costs your whole buy-in.' : 'skipping costs 15% of your buy-in.'}
                    </p>
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>

      {/* Sticky bottom bar — primary always visible */}
      <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 20, pointerEvents: 'none' }}>
        <div style={{ height: 16, background: 'linear-gradient(to bottom, rgba(10,10,10,0), rgba(10,10,10,0.9))' }} />
        <div style={{ background: 'rgba(10,10,10,0.9)', padding: '16px 24px', pointerEvents: 'auto', maxWidth: 480, margin: '0 auto' }}>
          {!connected && (
            <p role="status" style={{ fontSize: 13, lineHeight: '18px', color: 'rgba(255,255,255,0.55)', margin: '0 0 12px' }}>
              creating a room needs a quick email sign-in for now, even for free play. no money needed.
            </p>
          )}
          {error && connected && (
            <p role="alert" style={{ fontSize: 13, color: 'var(--coral)', margin: '0 0 12px' }}>{error}</p>
          )}
          <button
            className="btn btn-degen"
            onClick={handleCreate}
            disabled={loading}
            aria-busy={loading}
            style={{ width: '100%', height: 56, borderRadius: 28, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
          >
            {loading ? (
              <>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ animation: 'spin 1s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
                creating…
              </>
            ) : !connected ? 'sign in to create' : staked ? (
              <>create room · <SolMark size={14} tone="dark" /> {buyInRaw}</>
            ) : 'create room'}
          </button>
          {isDev && (
            <button
              onClick={() => { createTestGame(mode, classicSub); navigate('/game?dev=1'); }}
              className="mono"
              style={{ width: '100%', padding: '8px 0', marginTop: 8, borderRadius: 100, background: 'none', border: '1px dashed rgba(255,255,255,0.2)', color: 'rgba(255,255,255,0.55)', fontSize: 11, cursor: 'pointer', textTransform: 'uppercase', letterSpacing: '0.08em' }}
            >
              dev · test room · {MODES.find(m => m.id === mode)?.label ?? mode}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
