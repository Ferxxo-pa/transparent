import { assertPrivyClaims } from '../supabase/functions/_shared/privyAuth.ts';

const now = Date.UTC(2026, 11, 30, 12, 0, 0);

function claims(extra: Record<string, unknown> = {}) {
  return { exp: now / 1000 + 3600, iat: now / 1000 - 10, ...extra };
}

Deno.test('privy claims accept a current token', () => {
  assertPrivyClaims(claims({ nbf: now / 1000 - 5 }), now);
});

Deno.test('privy claims reject nbf an hour ahead', () => {
  let failed = false;
  try {
    assertPrivyClaims(claims({ nbf: now / 1000 + 3600 }), now);
  } catch (err) {
    failed = String(err).includes('not valid yet');
  }
  if (!failed) throw new Error('future nbf was accepted');
});

Deno.test('privy claims reject iat an hour ahead', () => {
  let failed = false;
  try {
    assertPrivyClaims(claims({ iat: now / 1000 + 3600 }), now);
  } catch (err) {
    failed = String(err).includes('issued in the future');
  }
  if (!failed) throw new Error('future iat was accepted');
});
