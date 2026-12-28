import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { usePrivy } from '@privy-io/react-auth';
import { claimCard, claimNtag424, ClaimResult } from '../lib/credits';
import { parseCardToken } from '../../supabase/functions/_shared/cards';
import { isE2EAuth, readE2ESession } from '../lib/e2eAuth';
import { ConfettiBurst } from '../components/StageBits';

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
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClaimResult | null>(null);

  const queryPicc = searchParams.get('picc') ?? '';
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
  }, [queryPicc, queryCmac, queryRoom]);

  const tap = useMemo(() => {
    if (/^[0-9A-Fa-f]{32}$/.test(queryPicc) && /^[0-9A-Fa-f]{16}$/.test(queryCmac)) {
      return { picc: queryPicc.toUpperCase(), cmac: queryCmac.toUpperCase() };
    }
    return readStoredTap();
  }, [queryPicc, queryCmac]);

  const parsed = cardToken ? parseCardToken(decodeURIComponent(cardToken)) : null;
  const devPreview = import.meta.env.DEV && cardToken === 'demo-player';
  const canClaim = Boolean(parsed || devPreview || tap);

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

  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, position: 'relative' }}>
      <ConfettiBurst active={Boolean(result?.ok && !genuineLaterTap)} />
      <div className="glass glass-strong claim-shimmer" style={{ width: '100%', maxWidth: 440, padding: '28px 24px', borderRadius: 28 }}>
        <p className="mono" style={{ fontSize: 11, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--acid)' }}>
          nfc card
        </p>
        <h1 className="display" style={{ fontSize: 34, margin: '8px 0 12px' }}>
          {result ? (genuineLaterTap ? 'genuine card' : role === 'host' ? 'host card' : 'player card') : 'claim card'}
        </h1>

        {!canClaim && (
          <p role="alert" style={{ color: 'var(--coral)' }}>
            {ntagTap ? 'Tap your card again to get a fresh link.' : 'This card link is not valid.'}
          </p>
        )}

        {canClaim && !result && (
          <>
            <p style={{ color: 'var(--ink-soft)', fontSize: 14, lineHeight: 1.5 }}>
              100 credits · one-time claim
            </p>
            {error && (
              <p role="alert" style={{ color: 'var(--coral)', marginTop: 14 }}>{error}</p>
            )}
            <button
              type="button"
              className="btn btn-degen"
              style={{ width: '100%', marginTop: 22 }}
              disabled={working || (!ready && !devPreview)}
              onClick={() => (authenticated || devPreview ? claim() : login())}
            >
              {working ? 'claiming…' : authenticated || devPreview ? 'claim card' : 'log in'}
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
              This card is already claimed.
            </p>
            <button type="button" className="btn btn-degen" style={{ width: '100%', marginTop: 22 }} onClick={() => navigate(activeRoom.length >= 6 ? `/join/${activeRoom}` : role === 'host' ? '/create' : '/join')}>
              {activeRoom.length >= 6 ? 'join room' : role === 'host' ? 'start room' : 'join room'}
            </button>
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
                : `Card ${serial} added ${result.granted ?? 0} credits.`}
              {' '}Balance: {result.balance ?? 0}. These credits cannot be sent or cashed out.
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
