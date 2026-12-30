import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aesCmac,
  bytesToHex,
  computeSdmMac,
  decryptPiccData,
  diversifyFromM,
  diversifyKey,
  hexToBytes,
  sessionMacKey,
  verifySun,
} from '../supabase/functions/_shared/ntag424.ts';
import { decideNtagTap, MAX_CARDS_PER_USER } from '../supabase/functions/_shared/cards.ts';

const ZERO_KEY = new Uint8Array(16);

test('AN12196 Table 5 SUN vector decrypts and verifies with all-zero keys', () => {
  const picc = hexToBytes('EF963FF7828658A599F3041510671E88')!;
  const decoded = decryptPiccData(ZERO_KEY, picc);
  assert.ok(decoded);
  assert.equal(bytesToHex(decoded.uid), '04DE5F1EACC040');
  assert.equal(decoded.counter, 61);
  assert.equal(bytesToHex(decoded.counterBytes), '3D0000');

  const session = sessionMacKey(ZERO_KEY, decoded.uid, decoded.counterBytes);
  assert.equal(bytesToHex(session), '3FB5F6E3A807A03D5E3570ACE393776F');

  const mac = computeSdmMac(ZERO_KEY, decoded.uid, decoded.counterBytes);
  assert.equal(bytesToHex(mac), '94EED9EE65337086');

  const verified = verifySun({
    piccHex: 'EF963FF7828658A599F3041510671E88',
    cmacHex: '94EED9EE65337086',
    metaKey: ZERO_KEY,
    fileReadKeyForUid: () => ZERO_KEY,
  });
  assert.deepEqual(verified, { ok: true, uidHex: '04DE5F1EACC040', counter: 61 });
});

test('AN10922 AES-128 diversification example matches', () => {
  const master = hexToBytes('00112233445566778899AABBCCDDEEFF')!;
  const m = hexToBytes('04782E21801D803042F5' + Buffer.from('NXP Abu', 'ascii').toString('hex'))!;
  const diversified = diversifyFromM(master, m);
  assert.equal(bytesToHex(diversified), 'A8DD63A3B89D54B37CA802473FDA9175');
});

test('TRANSPARENT diversification is deterministic and UID-specific', () => {
  const master = hexToBytes('00112233445566778899AABBCCDDEEFF')!;
  const uidA = hexToBytes('04DE5F1EACC040')!;
  const uidB = hexToBytes('04782E21801D80')!;
  const a1 = diversifyKey(master, uidA, 1);
  const a2 = diversifyKey(master, uidA, 1);
  const b1 = diversifyKey(master, uidB, 1);
  assert.equal(bytesToHex(a1), bytesToHex(a2));
  assert.notEqual(bytesToHex(a1), bytesToHex(b1));
  assert.equal(a1.length, 16);
});

test('tampered CMAC and PICCData are rejected', () => {
  const badMac = verifySun({
    piccHex: 'EF963FF7828658A599F3041510671E88',
    cmacHex: '94EED9EE65337087',
    metaKey: ZERO_KEY,
    fileReadKeyForUid: () => ZERO_KEY,
  });
  assert.equal(badMac.ok, false);

  const badPicc = verifySun({
    piccHex: 'EF963FF7828658A599F3041510671E89',
    cmacHex: '94EED9EE65337086',
    metaKey: ZERO_KEY,
    fileReadKeyForUid: () => ZERO_KEY,
  });
  assert.equal(badPicc.ok, false);
});

test('AES-CMAC of empty input is 16 bytes', () => {
  const mac = aesCmac(ZERO_KEY, new Uint8Array(0));
  assert.equal(mac.length, 16);
});

test('replay/stale counter, unknown UID, blocked card, and 5-card cap', () => {
  assert.equal(decideNtagTap({ found: false }, 61, 'did:privy:a').result, 'unknown');
  assert.equal(
    decideNtagTap({ found: true, status: 'blocked', lastCounter: 10, claimedBy: null, claimedCount: 0 }, 61, 'did:privy:a').result,
    'blocked',
  );
  assert.equal(
    decideNtagTap({ found: true, status: 'unclaimed', lastCounter: 61, claimedBy: null, claimedCount: 0 }, 61, 'did:privy:a').result,
    'stale',
  );
  assert.equal(
    decideNtagTap({ found: true, status: 'unclaimed', lastCounter: 10, claimedBy: null, claimedCount: 0 }, 61, 'did:privy:a').result,
    'claimed',
  );
  assert.equal(
    decideNtagTap({ found: true, status: 'claimed', lastCounter: 61, claimedBy: 'did:privy:a', claimedCount: 1 }, 62, 'did:privy:a').result,
    'owner_tap',
  );
  assert.equal(
    decideNtagTap({ found: true, status: 'unclaimed', lastCounter: 10, claimedBy: null, claimedCount: MAX_CARDS_PER_USER }, 61, 'did:privy:a').result,
    'cap',
  );
});
