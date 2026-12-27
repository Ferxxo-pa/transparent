// NTAG 424 DNA SUN/SDM verification.
// AES-128-CBC PICCData decrypt, AN10922 key diversification, truncated AES-CMAC.
// WebCrypto has no CMAC and AES-CBC always applies PKCS#7, so AES-128 is
// implemented here and CBC is done without padding.

const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) INV_SBOX[SBOX[i]!] = i;

const RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function xtime(a: number): number {
  return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff;
}

function mul(a: number, b: number): number {
  let p = 0;
  let aa = a;
  let bb = b;
  for (let i = 0; i < 8; i++) {
    if (bb & 1) p ^= aa;
    const hi = aa & 0x80;
    aa = (aa << 1) & 0xff;
    if (hi) aa ^= 0x1b;
    bb >>= 1;
  }
  return p;
}

function expandKey(key: Uint8Array): Uint8Array {
  const roundKeys = new Uint8Array(176);
  roundKeys.set(key.subarray(0, 16));
  let generated = 16;
  let rconIter = 1;
  const temp = new Uint8Array(4);
  while (generated < 176) {
    temp.set(roundKeys.subarray(generated - 4, generated));
    if (generated % 16 === 0) {
      const t = temp[0]!;
      temp[0] = SBOX[temp[1]!]!;
      temp[1] = SBOX[temp[2]!]!;
      temp[2] = SBOX[temp[3]!]!;
      temp[3] = SBOX[t]!;
      temp[0] ^= RCON[rconIter++]!;
    }
    for (let i = 0; i < 4; i++) {
      roundKeys[generated] = roundKeys[generated - 16]! ^ temp[i]!;
      generated++;
    }
  }
  return roundKeys;
}

function addRoundKey(state: Uint8Array, roundKeys: Uint8Array, round: number) {
  const offset = round * 16;
  for (let i = 0; i < 16; i++) state[i] ^= roundKeys[offset + i]!;
}

function subBytes(state: Uint8Array, box: Uint8Array) {
  for (let i = 0; i < 16; i++) state[i] = box[state[i]!]!;
}

function shiftRows(state: Uint8Array) {
  const t = state[1]!;
  state[1] = state[5]!;
  state[5] = state[9]!;
  state[9] = state[13]!;
  state[13] = t;
  const t0 = state[2]!;
  const t1 = state[6]!;
  state[2] = state[10]!;
  state[6] = state[14]!;
  state[10] = t0;
  state[14] = t1;
  const u = state[15]!;
  state[15] = state[11]!;
  state[11] = state[7]!;
  state[7] = state[3]!;
  state[3] = u;
}

function invShiftRows(state: Uint8Array) {
  const t = state[13]!;
  state[13] = state[9]!;
  state[9] = state[5]!;
  state[5] = state[1]!;
  state[1] = t;
  const t0 = state[2]!;
  const t1 = state[6]!;
  state[2] = state[10]!;
  state[6] = state[14]!;
  state[10] = t0;
  state[14] = t1;
  const u = state[3]!;
  state[3] = state[7]!;
  state[7] = state[11]!;
  state[11] = state[15]!;
  state[15] = u;
}

function mixColumns(state: Uint8Array) {
  for (let c = 0; c < 4; c++) {
    const i = c * 4;
    const a0 = state[i]!;
    const a1 = state[i + 1]!;
    const a2 = state[i + 2]!;
    const a3 = state[i + 3]!;
    state[i] = xtime(a0) ^ xtime(a1) ^ a1 ^ a2 ^ a3;
    state[i + 1] = a0 ^ xtime(a1) ^ xtime(a2) ^ a2 ^ a3;
    state[i + 2] = a0 ^ a1 ^ xtime(a2) ^ xtime(a3) ^ a3;
    state[i + 3] = xtime(a0) ^ a0 ^ a1 ^ a2 ^ xtime(a3);
  }
}

function invMixColumns(state: Uint8Array) {
  for (let c = 0; c < 4; c++) {
    const i = c * 4;
    const a0 = state[i]!;
    const a1 = state[i + 1]!;
    const a2 = state[i + 2]!;
    const a3 = state[i + 3]!;
    state[i] = mul(a0, 0x0e) ^ mul(a1, 0x0b) ^ mul(a2, 0x0d) ^ mul(a3, 0x09);
    state[i + 1] = mul(a0, 0x09) ^ mul(a1, 0x0e) ^ mul(a2, 0x0b) ^ mul(a3, 0x0d);
    state[i + 2] = mul(a0, 0x0d) ^ mul(a1, 0x09) ^ mul(a2, 0x0e) ^ mul(a3, 0x0b);
    state[i + 3] = mul(a0, 0x0b) ^ mul(a1, 0x0d) ^ mul(a2, 0x09) ^ mul(a3, 0x0e);
  }
}

export function aes128EncryptBlock(key: Uint8Array, block: Uint8Array): Uint8Array {
  const roundKeys = expandKey(key);
  const state = new Uint8Array(block.subarray(0, 16));
  addRoundKey(state, roundKeys, 0);
  for (let round = 1; round < 10; round++) {
    subBytes(state, SBOX);
    shiftRows(state);
    mixColumns(state);
    addRoundKey(state, roundKeys, round);
  }
  subBytes(state, SBOX);
  shiftRows(state);
  addRoundKey(state, roundKeys, 10);
  return state;
}

export function aes128DecryptBlock(key: Uint8Array, block: Uint8Array): Uint8Array {
  const roundKeys = expandKey(key);
  const state = new Uint8Array(block.subarray(0, 16));
  addRoundKey(state, roundKeys, 10);
  for (let round = 9; round >= 1; round--) {
    invShiftRows(state);
    subBytes(state, INV_SBOX);
    addRoundKey(state, roundKeys, round);
    invMixColumns(state);
  }
  invShiftRows(state);
  subBytes(state, INV_SBOX);
  addRoundKey(state, roundKeys, 0);
  return state;
}

export function aes128CbcEncrypt(key: Uint8Array, plaintext: Uint8Array, iv = new Uint8Array(16)): Uint8Array {
  if (plaintext.length === 0 || plaintext.length % 16 !== 0) {
    throw new Error('plaintext must be a non-empty multiple of 16 bytes');
  }
  const out = new Uint8Array(plaintext.length);
  let prev = iv;
  for (let offset = 0; offset < plaintext.length; offset += 16) {
    const block = new Uint8Array(16);
    for (let i = 0; i < 16; i++) block[i] = plaintext[offset + i]! ^ prev[i]!;
    const enc = aes128EncryptBlock(key, block);
    out.set(enc, offset);
    prev = new Uint8Array(enc);
  }
  return out;
}

export function aes128CbcDecrypt(key: Uint8Array, ciphertext: Uint8Array, iv = new Uint8Array(16)): Uint8Array {
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    throw new Error('ciphertext must be a non-empty multiple of 16 bytes');
  }
  const out = new Uint8Array(ciphertext.length);
  let prev = iv;
  for (let offset = 0; offset < ciphertext.length; offset += 16) {
    const block = new Uint8Array(ciphertext.subarray(offset, offset + 16));
    const plain = aes128DecryptBlock(key, block);
    for (let i = 0; i < 16; i++) out[offset + i] = plain[i]! ^ prev[i]!;
    prev = block;
  }
  return out;
}

function xorBlock(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = a[i]! ^ b[i]!;
  return out;
}

function leftShiftOne(block: Uint8Array): Uint8Array {
  const out = new Uint8Array(16);
  let carry = 0;
  for (let i = 15; i >= 0; i--) {
    const next = (block[i]! & 0x80) ? 1 : 0;
    out[i] = ((block[i]! << 1) | carry) & 0xff;
    carry = next;
  }
  return out;
}

function generateSubkeys(key: Uint8Array): { k1: Uint8Array; k2: Uint8Array } {
  const l = aes128EncryptBlock(key, new Uint8Array(16));
  const k1 = leftShiftOne(l);
  if (l[0]! & 0x80) k1[15] ^= 0x87;
  const k2 = leftShiftOne(k1);
  if (k1[0]! & 0x80) k2[15] ^= 0x87;
  return { k1, k2 };
}

/** AES-CMAC (NIST SP 800-38B) over an arbitrary-length message. */
export function aesCmac(key: Uint8Array, message: Uint8Array): Uint8Array {
  const { k1, k2 } = generateSubkeys(key);
  const n = Math.ceil(message.length / 16) || 1;
  const complete = message.length > 0 && message.length % 16 === 0;
  let x = new Uint8Array(16);
  for (let i = 0; i < n - 1; i++) {
    const block = new Uint8Array(message.subarray(i * 16, i * 16 + 16));
    x = new Uint8Array(aes128EncryptBlock(key, xorBlock(x, block)));
  }
  const last = new Uint8Array(16);
  if (complete) {
    last.set(message.subarray((n - 1) * 16, n * 16));
    for (let i = 0; i < 16; i++) last[i] ^= k1[i]!;
  } else {
    const remaining = message.subarray((n - 1) * 16);
    last.set(remaining);
    last[remaining.length] = 0x80;
    for (let i = 0; i < 16; i++) last[i] ^= k2[i]!;
  }
  return aes128EncryptBlock(key, xorBlock(x, last));
}

export function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim();
  if (!/^[0-9A-Fa-f]*$/.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export const PICC_DATA_TAG = 0xc7;
export const DIVERSIFY_LABEL = 'TRANSPARENT';

/**
 * AN10922 AES-128 diversification.
 * M = UID (7) || key number (1) || ASCII label. D = 0x01 || M.
 * When M is longer than 15 bytes, the diversified key is AES-CMAC(master, D).
 */
export function diversifyKey(masterKey: Uint8Array, uid: Uint8Array, keyNumber: number, label = DIVERSIFY_LABEL): Uint8Array {
  if (masterKey.length !== 16) throw new Error('master key must be 16 bytes');
  if (uid.length !== 7) throw new Error('UID must be 7 bytes');
  const labelBytes = new TextEncoder().encode(label);
  const m = new Uint8Array(uid.length + 1 + labelBytes.length);
  m.set(uid, 0);
  m[uid.length] = keyNumber & 0xff;
  m.set(labelBytes, uid.length + 1);
  const d = new Uint8Array(1 + m.length);
  d[0] = 0x01;
  d.set(m, 1);
  return aesCmac(masterKey, d);
}

/** AN10922 example helper: CMAC over 0x01 || M for any M longer than 15 bytes. */
export function diversifyFromM(masterKey: Uint8Array, m: Uint8Array): Uint8Array {
  const d = new Uint8Array(1 + m.length);
  d[0] = 0x01;
  d.set(m, 1);
  return aesCmac(masterKey, d);
}

export interface PiccData {
  uid: Uint8Array;
  uidHex: string;
  counter: number;
  counterBytes: Uint8Array;
  tag: number;
}

export function decryptPiccData(metaKey: Uint8Array, picc: Uint8Array): PiccData | null {
  if (metaKey.length !== 16 || picc.length !== 16) return null;
  const plain = aes128CbcDecrypt(metaKey, picc);
  const tag = plain[0]!;
  if (tag !== PICC_DATA_TAG) return null;
  const uid = plain.subarray(1, 8);
  const counterBytes = plain.subarray(8, 11);
  const counter = counterBytes[0]! | (counterBytes[1]! << 8) | (counterBytes[2]! << 16);
  return {
    uid: new Uint8Array(uid),
    uidHex: bytesToHex(uid),
    counter,
    counterBytes: new Uint8Array(counterBytes),
    tag,
  };
}

export function sessionMacKey(fileReadKey: Uint8Array, uid: Uint8Array, counterBytes: Uint8Array): Uint8Array {
  const sv2 = new Uint8Array(16);
  sv2.set([0x3c, 0xc3, 0x00, 0x01, 0x00, 0x80], 0);
  sv2.set(uid, 6);
  sv2.set(counterBytes, 13);
  return aesCmac(fileReadKey, sv2);
}

export function truncateSdmMac(fullMac: Uint8Array): Uint8Array {
  const out = new Uint8Array(8);
  for (let i = 0; i < 8; i++) out[i] = fullMac[i * 2 + 1]!;
  return out;
}

export function computeSdmMac(fileReadKey: Uint8Array, uid: Uint8Array, counterBytes: Uint8Array): Uint8Array {
  const session = sessionMacKey(fileReadKey, uid, counterBytes);
  return truncateSdmMac(aesCmac(session, new Uint8Array(0)));
}

export interface SunVerifyOk {
  ok: true;
  uidHex: string;
  counter: number;
}

export interface SunVerifyFail {
  ok: false;
  reason: 'format' | 'decrypt' | 'mac';
}

export function verifySun(opts: {
  piccHex: string;
  cmacHex: string;
  metaKey: Uint8Array;
  fileReadKeyForUid: (uid: Uint8Array) => Uint8Array;
}): SunVerifyOk | SunVerifyFail {
  if (!/^[0-9A-Fa-f]{32}$/.test(opts.piccHex) || !/^[0-9A-Fa-f]{16}$/.test(opts.cmacHex)) {
    return { ok: false, reason: 'format' };
  }
  const picc = hexToBytes(opts.piccHex);
  const cmac = hexToBytes(opts.cmacHex);
  if (!picc || !cmac) return { ok: false, reason: 'format' };
  const decoded = decryptPiccData(opts.metaKey, picc);
  if (!decoded) return { ok: false, reason: 'decrypt' };
  const expected = computeSdmMac(opts.fileReadKeyForUid(decoded.uid), decoded.uid, decoded.counterBytes);
  if (!timingSafeEqualBytes(expected, cmac)) return { ok: false, reason: 'mac' };
  return { ok: true, uidHex: decoded.uidHex, counter: decoded.counter };
}

export function mintSun(opts: {
  uid: Uint8Array;
  counter: number;
  metaKey: Uint8Array;
  fileReadKey: Uint8Array;
  padding?: Uint8Array;
}): { picc: string; cmac: string } {
  const plain = new Uint8Array(16);
  plain[0] = PICC_DATA_TAG;
  plain.set(opts.uid, 1);
  plain[8] = opts.counter & 0xff;
  plain[9] = (opts.counter >> 8) & 0xff;
  plain[10] = (opts.counter >> 16) & 0xff;
  const pad = opts.padding ?? new Uint8Array([0xda, 0x5c, 0xf6, 0x09, 0x41]);
  plain.set(pad.subarray(0, 5), 11);
  const picc = aes128CbcEncrypt(opts.metaKey, plain);
  const counterBytes = plain.subarray(8, 11);
  const cmac = computeSdmMac(opts.fileReadKey, opts.uid, counterBytes);
  return { picc: bytesToHex(picc), cmac: bytesToHex(cmac) };
}

export function parseHexKey(value: string | undefined | null): Uint8Array | null {
  if (!value) return null;
  const bytes = hexToBytes(value.replace(/^0x/i, ''));
  if (!bytes || bytes.length !== 16) return null;
  return bytes;
}

export const MAX_CARDS_PER_USER = 5;
