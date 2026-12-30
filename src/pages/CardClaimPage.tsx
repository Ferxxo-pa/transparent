import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { usePrivy } from '@privy-io/react-auth';
import { claimCard, claimNtag424, ClaimResult } from '../lib/credits';
import { openCardRoom, reserveCardTap } from '../lib/cardRoom';
import { supabase } from '../lib/supabase';
import { cardHistoryLine, tapHeadline, type PowerupCard } from '../lib/week1';
import { useGame } from '../contexts/GameContext';
import { usePrivyWallet } from '../contexts/PrivyContext';
import { parseCardToken } from '../../supabase/functions/_shared/cards';
import { isE2EAuth, readE2ESession } from '../lib/e2eAuth';
import { ConfettiBurst } from '../components/StageBits';

let pendingReservation: Promise<string> | null = null;

const TAP_KEY = 'transparent_ntag_tap';
const ROOM_KEY = 'transparent_active_room';
const TAP_TTL_MS = 5 * 60 * 1000;

interface StoredTap {
  picc: string;
  cmac: string;
  savedAt: number;
}

function readStoredTap(): StoredTap | null {
  try {
    const raw = sessionStorage.getItem(TAP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTap;
    if (!parsed?.picc || !parsed?.cmac) return null;
    if (Date.now() - parsed.savedAt > TAP_TTL_MS) {
      sessionStorage.removeItem(TAP_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function PrivyClaimSession() {
  const privy = usePrivy();
  return {
    ready: privy.ready,
    authenticated: privy.authenticated,
    login: privy.login,
    logout: privy.logout,
    getAccessToken: privy.getAccessToken,
  };
}

function e2eClaimSession() {
  const session = readE2ESession();
  return {
    ready: true,
    authenticated: Boolean(session),
    login: () => {
      window.location.assign('/');
    },
    logout: async () => {
      localStorage.removeItem('transparent_e2e_session');
      window.location.reload();
    },
    getAccessToken: async () => (session ? `e2e:${session.userId}` : null),
  };
}

export const CardClaimPage: React.FC = () => {
  if (isE2EAuth()) return <CardClaimInner session={e2eClaimSession()} />;
  return <PrivyCardClaim />;
};

const PrivyCardClaim: React.FC = () => {
  const session = PrivyClaimSession();
  return <CardClaimInner session={session} />;
};

const CardClaimInner: React.FC<{
  session: {
    ready: boolean;
    authenticated: boolean;
    login: () => void;
    logout: () => Promise<void> | void;
    getAccessToken: () => Promise<string | null>;
  };
}> = ({ session: auth }) => {
  const { ready, authenticated, login, getAccessToken, logout } = auth;
  const { cardToken = '' } = useParams<{ cardToken: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [working, setWorking] = useState(false);
  const [asset, setAsset] = useState<PowerupCard | null>(null);
  const [holderName, setHolderName] = useState('');
  const [nickname, setNickname] = useState('');
  const [questionMode, setQuestionMode] = useState('classic');
  const [spice, setSpice] = useState('mild');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClaimResult | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const { joinGame } = useGame();
  const { publicKey, displayName, signMessage } = usePrivyWallet();
  const tapGeneration = useRef(0);

  const queryPicc = searchParams.get('picc') ?? '';
  const queryDev = searchParams.get('dev') === '1';
  const queryCmac = searchParams.get('cmac') ?? '';
  const queryRoom = (searchParams.get('room') ?? '').replace(/[^0-9]/g, '');
  const ntagTap = Boolean(queryPicc || queryCmac || (!cardToken && readStoredTap()));
  const activeRoom = queryRoom || (typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem(ROOM_KEY) ?? '') : '');

  useEffect(() => {
    if (queryRoom) sessionStorage.setItem(ROOM_KEY, queryRoom);
    if (!queryPicc && !queryCmac && !queryRoom) return;
    if (/^[0-9A-Fa-f]{32}$/.test(queryPicc) && /^[0-9A-Fa-f]{16}$/.test(queryCmac)) {
      const stored: StoredTap = { picc: queryPicc.toUpperCase(), cmac: queryCmac.toUpperCase(), savedAt: Date.now() };
      sessionStorage.setItem(TAP_KEY, JSON.stringify(stored));
    }
    window.history.replaceState({}, '', '/c');
    const tapKey = `${queryPicc}:${queryCmac}:${queryDev ? 'dev' : ''}`;
    const existing = sessionStorage.getItem('transparent_tap_reservation');
    const existingTap = sessionStorage.getItem('transparent_tap_reservation_key');
    if (existing && existingTap === tapKey) {
      pendingReservation = Promise.resolve(existing);
    } else if (pendingReservation && existingTap === tapKey) {
      // Strict Mode remounts reuse the in-flight reserve for this tap.
    } else if (/^[0-9A-Fa-f]{32}$/.test(queryPicc) && /^[0-9A-Fa-f]{16}$/.test(queryCmac)) {
      sessionStorage.removeItem('transparent_tap_reservation');
      sessionStorage.setItem('transparent_tap_reservation_key', tapKey);
      const generation = ++tapGeneration.current;
      pendingReservation = reserveCardTap({ picc: queryPicc, cmac: queryCmac, savedAt: Date.now() })
        .then((held) => {
          if (generation !== tapGeneration.current) return held.reservation;
          sessionStorage.setItem('transparent_tap_reservation', held.reservation);
          sessionStorage.setItem('transparent_tap_reservation_key', tapKey);
          return held.reservation;
        });
      void pendingReservation.catch(() => undefined);
    } else if (queryDev) {
      sessionStorage.removeItem('transparent_tap_reservation');
      sessionStorage.setItem('transparent_tap_reservation_key', tapKey);
      const generation = ++tapGeneration.current;
      pendingReservation = reserveCardTap({ savedAt: Date.now(), dev: true })
        .then((held) => {
          if (generation !== tapGeneration.current) return held.reservation;
          sessionStorage.setItem('transparent_tap_reservation', held.reservation);
          sessionStorage.setItem('transparent_tap_reservation_key', tapKey);
          return held.reservation;
        });
      void pendingReservation.catch(() => undefined);
    }
  }, [queryPicc, queryCmac, queryRoom, queryDev]);

  const tap = useMemo(() => {
    if (/^[0-9A-Fa-f]{32}$/.test(queryPicc) && /^[0-9A-Fa-f]{16}$/.test(queryCmac)) {
      return { picc: queryPicc.toUpperCase(), cmac: queryCmac.toUpperCase() };
    }
    return readStoredTap();
  }, [queryPicc, queryCmac]);

  const parsed = cardToken ? parseCardToken(decodeURIComponent(cardToken)) : null;
  const devPreview = import.meta.env.DEV && cardToken === 'demo-player';
  const canClaim = Boolean(parsed || devPreview || tap || queryDev);

  const play = async () => {
    const wallet = publicKey?.toBase58();
    if (!wallet) {
      login();
      return;
    }
    const seatName = nickname.trim() || displayName;
    if (!seatName) {
      setError('add a nickname');
      return;
    }
    setWorking(true);
    setError(null);
    const generation = tapGeneration.current;
    const stale = () => generation !== tapGeneration.current;
    try {
      const stored = readStoredTap();
      const token = await getAccessToken();
      if (stale()) return;
      if (!token) {
        setError('log in to sit down');
        setWorking(false);
        return;
      }
      let reservation = sessionStorage.getItem('transparent_tap_reservation');
      if (!reservation && pendingReservation) reservation = await pendingReservation;
      if (stale()) return;
      if (!reservation && (tap || stored || queryDev)) {
        const held = await reserveCardTap({
          picc: tap?.picc ?? stored?.picc,
          cmac: tap?.cmac ?? stored?.cmac,
          savedAt: stored?.savedAt ?? Date.now(),
          dev: queryDev || (!tap && !stored),
        });
        if (stale()) return;
        reservation = held.reservation;
        sessionStorage.setItem('transparent_tap_reservation', reservation);
      }
      const walletMessage = `transparent-wallet:${wallet}`;
      const openOnce = (walletSignature: string) => openCardRoom({
        picc: tap?.picc ?? stored?.picc,
        cmac: tap?.cmac ?? stored?.cmac,
        savedAt: stored?.savedAt ?? Date.now(),
        wallet,
        name: seatName,
        dev: queryDev || (!tap && !stored),
        accessToken: token,
        reservation: reservation ?? undefined,
        questionMode,
        spice,
        walletMessage,
        walletSignature,
      });
      let opened;
      try {
        opened = await openOnce('');
      } catch (err) {
        if (stale()) return;
        if (!(err instanceof Error) || err.message !== 'wallet ownership proof required') throw err;
        const signed = signMessage ? await signMessage(new TextEncoder().encode(walletMessage)) : null;
        if (stale()) return;
        opened = await openOnce(signed ? btoa(String.fromCharCode(...signed)) : '');
      }
      if (stale()) return;
      if (opened.action === 'claim-powerup') {
        sessionStorage.removeItem(TAP_KEY);
        sessionStorage.removeItem('transparent_tap_reservation');
        const tapState = opened.tapState ?? (opened.journey ? 'former_owner' : 'first_claim');
        setResult({
          ok: true,
          granted: 0,
          balance: 0,
          result: tapState === 'former_owner' ? 'other_owner_tap' : tapState === 'current_owner' ? 'owner_tap' : undefined,
          tapState,
          firstFinder: opened.firstFinder ?? null,
          currentHolder: opened.currentHolder ?? opened.card?.owner_wallet ?? null,
          history: opened.history ?? [],
          card: { id: opened.card?.id ?? '', serial: opened.card?.serial ?? '', role: 'player' },
        });
        if (opened.currentHolder) setHolderName(opened.currentHolder);
        return;
      }
      if (!opened.roomCode) throw new Error('could not open the table');
      sessionStorage.removeItem(TAP_KEY);
      sessionStorage.removeItem('transparent_tap_reservation');
      const joined = await joinGame(opened.roomCode, seatName);
      if (stale()) return;
      if (!joined) throw new Error('could not sit down');
      navigate('/waiting');
    } catch (err) {
      if (stale()) return;
      setError(err instanceof Error ? err.message : 'could not open the table');
    } finally {
      if (!stale()) setWorking(false);
    }
  };

  const claim = async () => {
    if (devPreview) {
      setResult({
        ok: true,
        granted: 100,
        balance: 100,
        card: { id: 'demo', serial: 'P0001', role: 'player' },
      });
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const token = await getAccessToken();
      if (tap) {
        if (!token) throw new Error('Log in to claim this card');
        const claimed = await claimNtag424(tap.picc, tap.cmac, token);
        sessionStorage.removeItem(TAP_KEY);
        setResult(claimed);
        return;
      }
      if (!parsed) return;
      if (!token) throw new Error('Log in to claim this card');
      const claimed = await claimCard(parsed.id + '.' + parsed.signature, token);
      setResult(claimed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim this card');
    } finally {
      setWorking(false);
    }
  };

  const role = result?.card?.role;
  const serial = result?.card?.serial;
  const genuineLaterTap = result?.result === 'owner_tap' || result?.result === 'other_owner_tap';

  useEffect(() => {
    const serial = result?.card?.serial;
    if (!serial) return;
    void (async () => {
      const { data } = await supabase.from('powerup_cards').select('*').eq('serial', serial).maybeSingle();
      if (!data) return;
      setAsset({
        id: String(data.id),
        serial: String(data.serial),
        kind: (data.kind as PowerupCard['kind']) ?? 'reverse',
        ownerWallet: String(data.owner_wallet ?? ''),
        edition: String(data.edition ?? 'first'),
        gamesPlayed: Number(data.games_played ?? 0),
        tablesPlayed: Number(data.tables_played ?? 0),
        uses: Number(data.uses ?? 0),
        mintAddress: (data.mint_address as string | null) ?? null,
      });
      setHolderName(String(data.first_finder ?? ''));
    })();
  }, [result?.card?.serial]);

  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, position: 'relative' }}>
      <ConfettiBurst active={Boolean(result?.ok && !genuineLaterTap)} />
      <div className="glass glass-strong claim-shimmer" style={{ width: '100%', maxWidth: 440, padding: '28px 24px', borderRadius: 28 }}>
        <p className="mono" style={{ fontSize: 11, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--acid)' }}>
          nfc card
        </p>
        <h1 className="display" style={{ fontSize: 34, margin: '8px 0 12px' }}>
          {result
            ? (result.result === 'other_owner_tap'
              ? 'Currently with another player'
              : result.result === 'owner_tap'
                ? 'In your hand'
                : role === 'host' ? 'host card' : 'player card')
            : (tap || queryDev ? 'claim card' : 'claim card')}
        </h1>
        {asset && (
          <p className="mono" style={{ fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.5 }}>
            {result?.tapState === 'current_owner'
              ? 'In your hand'
              : result?.tapState === 'former_owner'
                ? `Currently with ${result.currentHolder || holderName || 'another player'}`
                : tapHeadline('first', result?.firstFinder || undefined, asset.gamesPlayed, asset.tablesPlayed)}
            {' · '}
            {cardHistoryLine(asset)}
            {asset.mintAddress ? ` · ${asset.mintAddress.slice(0, 6)}` : ' · asset pending'}
          </p>
        )}
        {result?.ok && (result.tapState === 'current_owner' || result.tapState === 'former_owner') && (
          <div className="mono" style={{ fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.6, marginBottom: 12 }}>
            <p>Current holder: {result.currentHolder || 'unknown'}</p>
            <p>Original finder: {result.firstFinder || 'unknown'}</p>
            {(result.history ?? []).length > 0 && (
              <ul style={{ paddingLeft: 18, margin: '8px 0 0' }}>
                {(result.history ?? []).map((row, index) => (
                  <li key={`${row.event ?? 'move'}-${index}`}>{row.event ?? 'move'}: {row.from_wallet || 'custody'} → {row.to_wallet || 'unknown'}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!canClaim && (
          <p role="alert" style={{ color: 'var(--coral)' }}>
            {ntagTap ? 'Tap your card again to get a fresh link.' : 'This card link is not valid.'}
          </p>
        )}

        {canClaim && !result && (
          <>
            <p style={{ color: 'var(--ink-soft)', fontSize: 14, lineHeight: 1.5 }}>
              this card opens the table
            </p>
            {authenticated && (tap || queryDev) && (
              <input
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="nickname"
                aria-label="nickname"
                style={{ width: '100%', marginTop: 14, height: 48, borderRadius: 16, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(255,255,255,0.06)', color: '#fff', padding: '0 14px' }}
              />
            )}
            {authenticated && (tap || queryDev) && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 10 }}>
                <select aria-label="mode" value={questionMode} onChange={(e) => setQuestionMode(e.target.value)} style={{ height: 44, borderRadius: 14, background: '#141414', color: '#fff', border: '1px solid rgba(255,255,255,0.12)' }}>
                  <option value="classic">Classic</option>
                  <option value="exposer">Exposer</option>
                  <option value="storyteller">Storyteller</option>
                  <option value="liar">Liar</option>
                  <option value="free-for-all">Free for all</option>
                </select>
                <select aria-label="spice" value={spice} onChange={(e) => setSpice(e.target.value)} style={{ height: 44, borderRadius: 14, background: '#141414', color: '#fff', border: '1px solid rgba(255,255,255,0.12)' }}>
                  <option value="mild">Mild</option>
                  <option value="spicy">Spicy</option>
                </select>
              </div>
            )}
            {error && (
              <p role="alert" style={{ color: 'var(--coral)', marginTop: 14 }}>{error}</p>
            )}
            <button
              type="button"
              className="btn btn-degen"
              style={{ width: '100%', marginTop: 22 }}
              disabled={working || !ready}
              onClick={() => {
                if (!authenticated && !devPreview) { login(); return; }
                if (tap || queryDev) void play();
                else void claim();
              }}
            >
              {working ? 'opening…' : authenticated || devPreview ? ((tap || queryDev) ? 'play' : 'claim card') : 'log in'}
            </button>
            {activeRoom.length >= 6 && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ width: '100%', marginTop: 10, height: 48, borderRadius: 100 }}
                onClick={() => navigate(`/join/${activeRoom}`)}
              >
                join room
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              style={{ width: '100%', marginTop: 10, height: 48 }}
              onClick={() => {
                tapGeneration.current += 1;
                sessionStorage.removeItem('transparent_tap_reservation');
                sessionStorage.removeItem('transparent_tap_reservation_key');
                sessionStorage.removeItem(TAP_KEY);
                pendingReservation = null;
                navigate('/');
              }}
            >
              cancel
            </button>
            {authenticated && (
              <button type="button" onClick={() => logout()} className="mono" style={{ marginTop: 12, minHeight: 44, background: 'none', border: 'none', color: 'rgba(255,255,255,0.78)', cursor: 'pointer', textDecoration: 'underline' }}>
                use another email
              </button>
            )}
          </>
        )}

        {result?.ok && genuineLaterTap && (
          <>
            <p style={{ color: 'var(--ink-soft)', fontSize: 14, lineHeight: 1.5 }}>
              {result?.result === 'other_owner_tap'
                ? 'This card has moved on. Game-key cards stay with the finder.'
                : 'In your hand'}
            </p>
            <button
              type="button"
              className="btn btn-degen"
              style={{ width: '100%', marginTop: 22 }}
              onClick={() => {
                if (result?.result === 'owner_tap') {
                  navigate(`/create?card=${encodeURIComponent(result.card?.id ?? '')}&serial=${encodeURIComponent(serial ?? '')}`);
                  return;
                }
                setShowHistory(true);
              }}
            >
              {result?.result === 'owner_tap' ? 'play' : 'card history'}
            </button>
            {showHistory && result?.result !== 'owner_tap' && (
              <ul className="mono" style={{ paddingLeft: 18, margin: '12px 0 0', fontSize: 12, color: 'var(--ink-soft)', lineHeight: 1.6 }}>
                {(result?.history ?? []).length === 0 && <li>No ownership changes yet.</li>}
                {(result?.history ?? []).map((row, index) => (
                  <li key={`${row.event ?? 'move'}-${index}`}>{row.event ?? 'move'}: {row.from_wallet || 'custody'} → {row.to_wallet || 'unknown'}</li>
                ))}
              </ul>
            )}
          </>
        )}

        {result?.ok && !genuineLaterTap && role === 'host' && (
          <>
            <p style={{ color: 'var(--ink-soft)', fontSize: 14, lineHeight: 1.5 }}>
              Card {serial} is yours. Start a free-play room. The room name is filled in.
            </p>
            <button
              type="button"
              className="btn btn-degen"
              style={{ width: '100%', marginTop: 22 }}
              onClick={() => navigate(`/create?card=${encodeURIComponent(result.card?.id ?? '')}&serial=${encodeURIComponent(serial ?? '')}`)}
            >
              start room
            </button>
          </>
        )}

        {result?.ok && !genuineLaterTap && role === 'player' && (
          <>
            <p style={{ color: 'var(--ink-soft)', fontSize: 14, lineHeight: 1.5 }}>
              {result.alreadyClaimed
                ? `Card ${serial} was already on this account.`
                : `Card ${serial} is on this account.`}
              {' '}Each game starts at 100 tokens.
            </p>
            <button type="button" className="btn btn-degen" style={{ width: '100%', marginTop: 22 }} onClick={() => navigate('/join')}>
              join room
            </button>
          </>
        )}
      </div>
    </div>
  );
};
